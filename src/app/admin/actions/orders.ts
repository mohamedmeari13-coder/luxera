"use server";

import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import * as s from "@/db/schema";
import { auditStaff } from "@/lib/audit";
import { money, providerName } from "@/lib/admin/format";
import { guarded } from "@/lib/admin/guard";
import {
  OrderRefused,
  addOrderNote,
  cancelOrder,
  setOrderStatus,
  statusWords,
  verifyPayments,
} from "@/lib/admin/orders";
import { moneyMinor, text } from "@/lib/admin/parse";
import type { FormState } from "@/lib/forms";
import {
  RefundRefused,
  completeRefund,
  refundPayment,
} from "@/lib/payments/core";
import { creditAfterRefund } from "@/lib/invoicing/service";
import { settleRefundPoints } from "@/lib/marketing/loyalty";
import { notifyRefund } from "@/lib/messages/service";
import { onOrderPaid, resolver } from "@/lib/payments/service";
import {
  carrierCapabilities,
  isCarrierCode,
} from "@/lib/shipping/capabilities";
import {
  cancelShipment,
  createShipment,
  markShipment,
  recordShipment,
  refreshTracking,
} from "@/lib/shipping/core";
import { carrierResolver, onShipmentNotice } from "@/lib/shipping/service";
import { shippingMode } from "@/lib/shipping/registry";

type Form = (state: FormState, formData: FormData) => Promise<FormState>;

export async function orderStatusAction(
  orderId: string,
  to: string,
  ..._: Parameters<Form>
) {
  return guarded("orders.edit", async (member) => {
    await setOrderStatus(await getDb(), orderId, to, member.id);
    return `Marked ${statusWords[to]?.toLowerCase() ?? to}.`;
  });
}

export async function cancelOrderAction(
  orderId: string,
  _state: FormState,
  formData: FormData,
) {
  return guarded("orders.edit", async (member) => {
    const { wasPaid } = await cancelOrder(
      await getDb(),
      orderId,
      text(formData, "reason"),
      member.id,
      resolver,
    );
    return wasPaid
      ? "Cancelled, and the pieces are back in stock. Now refund the payment below."
      : "Cancelled. The held pieces are free to sell again.";
  });
}

export async function orderNoteAction(
  orderId: string,
  _state: FormState,
  formData: FormData,
) {
  return guarded("orders.view", async (member) => {
    await addOrderNote(
      await getDb(),
      orderId,
      text(formData, "body"),
      member.id,
    );
    return "Note added.";
  });
}

export async function verifyPaymentAction(
  orderId: string,
  ..._: Parameters<Form>
) {
  return guarded("orders.edit", async (member) => {
    const db = await getDb();
    const answers = await verifyPayments(
      db,
      orderId,
      resolver,
      onOrderPaid(db),
      member.id,
    );
    return `Asked the payment provider. ${answers.join("; ")}.`;
  });
}

const refundWords: Record<string, string> = {
  "payment was not captured":
    "This payment was not taken, so there is nothing to refund.",
  "amount is more than can be refunded":
    "That is more than is left to refund on this payment (refunds already asked for count too).",
};

export async function refundAction(
  paymentId: string,
  _state: FormState,
  formData: FormData,
) {
  return guarded("orders.refund", async (member) => {
    const db = await getDb();
    const [payment] = await db
      .select()
      .from(s.payments)
      .where(eq(s.payments.id, paymentId));
    if (!payment) throw new OrderRefused("There is no such payment.");
    const amount = moneyMinor(
      text(formData, "amount"),
      payment.currencyCode,
      "the amount",
    );
    if (amount === null || amount <= 0)
      throw new OrderRefused("Enter the amount to refund.");
    const reason = text(formData, "reason");
    if (!reason) throw new OrderRefused("Say why, for the record.");
    let outcome;
    try {
      outcome = await refundPayment(
        db,
        { paymentId, amountMinor: amount, reason, actorUserId: member.id },
        resolver,
      );
    } catch (error) {
      if (error instanceof RefundRefused)
        throw new OrderRefused(
          refundWords[error.message] ??
            `The refund could not start: ${error.message.replace(/ is not set up$/, " has no keys on this server")}.`,
        );
      throw error;
    }
    await auditStaff(db, {
      action: "order.refund_requested",
      actorUserId: member.id,
      entityType: "order",
      entityId: payment.orderId,
      after: { paymentId, amountMinor: amount, reason, status: outcome.status },
    });
    const amountText = money(amount, payment.currencyCode);
    switch (outcome.status) {
      case "succeeded": {
        const credit = await creditAfterRefund(db, outcome.refundId, member.id);
        await settleRefundPoints(db, outcome.refundId);
        await notifyRefund(db, outcome.refundId);
        return `Refunded ${amountText}.${credit}`;
      }
      case "pending":
        return `Refund of ${amountText} sent to the provider. It shows as done when the provider confirms it.`;
      case "manual":
        return `Recorded. Now make the refund of ${amountText} in ${providerName(payment.provider)}'s own back office, then mark it done below.`;
      default:
        throw new OrderRefused(
          "The payment provider refused the refund. Its answer is in the payment history below.",
        );
    }
  });
}

/** A refund made in the provider's back office (providers without a refund API). */
export async function refundDoneAction(
  refundId: string,
  ..._: Parameters<Form>
) {
  return guarded("orders.refund", async (member) => {
    const db = await getDb();
    const [refund] = await db
      .select()
      .from(s.refunds)
      .where(
        and(eq(s.refunds.id, refundId), eq(s.refunds.status, "requested")),
      );
    if (!refund)
      throw new OrderRefused("This refund is not waiting to be confirmed.");
    await completeRefund(db, refundId, member.id);
    await auditStaff(db, {
      action: "order.refund_confirmed",
      actorUserId: member.id,
      entityType: "order",
      entityId: refund.orderId,
      after: { refundId, amountMinor: refund.amountMinor },
    });
    const credit = await creditAfterRefund(db, refundId, member.id);
    await settleRefundPoints(db, refundId);
    await notifyRefund(db, refundId);
    return `Marked as refunded.${credit}`;
  });
}

export async function bookParcelAction(
  orderId: string,
  _state: FormState,
  formData: FormData,
) {
  return guarded("shipping.manage", async (member) => {
    const carrier = text(formData, "carrier");
    if (!isCarrierCode(carrier)) throw new OrderRefused("Choose a carrier.");
    const db = await getDb();
    const booked = await createShipment(
      db,
      carrierResolver,
      {
        orderId,
        carrierCode: carrier,
        direction:
          text(formData, "direction") === "return" ? "return" : "outbound",
        mode: shippingMode(),
        actor: { label: member.displayName },
      },
      onShipmentNotice(db),
    );
    return `Booked with ${carrierCapabilities[carrier].name}: ${booked.trackingNumber}. The label is below.`;
  });
}

export async function recordParcelAction(
  orderId: string,
  _state: FormState,
  formData: FormData,
) {
  return guarded("shipping.manage", async (member) => {
    const carrier = text(formData, "carrier");
    if (!isCarrierCode(carrier)) throw new OrderRefused("Choose the carrier.");
    const db = await getDb();
    await recordShipment(
      db,
      {
        orderId,
        carrierCode: carrier,
        trackingNumber: text(formData, "tracking"),
        direction:
          text(formData, "direction") === "return" ? "return" : "outbound",
        mode: shippingMode(),
        actor: { label: member.displayName },
      },
      onShipmentNotice(db),
    );
    return "Parcel recorded.";
  });
}

export async function cancelParcelAction(
  shipmentId: string,
  ..._: Parameters<Form>
) {
  return guarded("shipping.manage", async (member) => {
    const { voidedWithCarrier } = await cancelShipment(
      await getDb(),
      carrierResolver,
      shipmentId,
      { label: member.displayName },
    );
    return voidedWithCarrier
      ? "Parcel cancelled and its label voided with the carrier."
      : "Parcel cancelled. Do not hand its label to the carrier.";
  });
}

export async function trackParcelAction(
  shipmentId: string,
  ..._: Parameters<Form>
) {
  return guarded("orders.view", async () => {
    const db = await getDb();
    const result = await refreshTracking(
      db,
      carrierResolver,
      shipmentId,
      "poll",
      onShipmentNotice(db),
    );
    if (!result)
      throw new OrderRefused(
        "This carrier cannot be asked from here (no tracking service, or no keys).",
      );
    return result.changed
      ? `Updated: ${result.status.replace(/_/g, " ")}.`
      : "Asked the carrier: nothing new.";
  });
}

export async function markParcelAction(
  shipmentId: string,
  status: "in_transit" | "delivered",
  ..._: Parameters<Form>
) {
  return guarded("shipping.manage", async (member) => {
    const db = await getDb();
    await markShipment(
      db,
      shipmentId,
      status,
      { label: member.displayName },
      onShipmentNotice(db),
    );
    return status === "delivered"
      ? "Marked delivered."
      : "Marked as with the carrier.";
  });
}
