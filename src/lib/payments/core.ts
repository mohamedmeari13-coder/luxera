import { and, asc, eq, inArray, lt, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import type { ProviderEnvironment } from "@/db/schema/_shared";
import type { Locale } from "@/i18n/config";
import { auditSystem } from "@/lib/audit";
import { isCurrencyCode, type CurrencyCode } from "@/lib/money/currencies";
import { splitPaid } from "@/lib/money/split";
import {
  releaseStock,
  removeBoughtFromBag,
  reserveStock,
  sellStock,
} from "@/lib/orders/core";
import { releaseRewards, retakeRewards } from "@/lib/marketing/loyalty";
import { newToken, sha256 } from "@/lib/security/tokens";
import { httpsUrl } from "@/lib/security/urls";
import { providerCapabilities, type ProviderCode } from "./capabilities";
import { growReference } from "./providers/grow";
import {
  ProviderError,
  type PaymentAdapter,
  type StartResult,
  type StoredPayment,
  type Verdict,
  type WebhookRequest,
} from "./types";

/*
 * The payment engine. Every change of a payment's state goes through `settle`, which:
 *   - accepts only what a provider said through a signed message or a server-to-server answer;
 *   - checks the amount, the currency and our reference against the payment before believing it;
 *   - is safe to run twice for the same news (webhooks are retried; the return page also asks);
 *   - marks the order paid, turns its held pieces into a sale and empties the bag, in one transaction.
 * The database adds its own guard: an order cannot be marked paid without a captured payment of
 * exactly its total (migration 0003).
 */

export type Resolver = (code: ProviderCode) => PaymentAdapter | null;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type PaymentRow = typeof s.payments.$inferSelect;

export function stored(row: PaymentRow): StoredPayment {
  return {
    id: row.id,
    environment: row.environment,
    providerPaymentId: row.providerPaymentId,
    providerData: row.providerData,
    amountMinor: row.amountMinor,
    currency: row.currencyCode as CurrencyCode,
    capturedMinor: row.capturedMinor,
    createdAt: row.createdAt,
  };
}

/** The name of the added-tax line on a provider's payment page. */
const taxLabels: Record<Locale, string> = { en: "Tax", ar: "ضريبة", he: "מס" };

const OPEN = ["created", "pending", "requires_action"] as const;
const isOpen = (status: string) => (OPEN as readonly string[]).includes(status);
const TAKEN = ["captured", "partially_refunded", "refunded"] as const;
const isTaken = (status: string) =>
  (TAKEN as readonly string[]).includes(status);

// ---------- Starting a payment ----------

export type BeginInput = {
  orderId: string;
  provider: ProviderCode;
  mode: ProviderEnvironment;
  locale: Locale;
  /** Public address of the store, e.g. https://luxera.example. */
  baseUrl: string;
  /** The order's link secret, so the return page can show this order. */
  accessToken: string;
  maxInstallments: number;
  deliveryLabel: string;
};

export type BeginResult = (
  | { kind: "redirect"; url: string }
  | { kind: "post"; url: string; fields: Record<string, string> }
) & { paymentId: string };

export class PaymentStartFailed extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaymentStartFailed";
  }
}

/** Opens a payment attempt with a provider for an unpaid order. */
export async function beginPayment(
  db: Database,
  input: BeginInput,
  resolve: Resolver,
): Promise<BeginResult> {
  const adapter = resolve(input.provider);
  if (!adapter) throw new PaymentStartFailed(`${input.provider} is not set up`);
  const [order] = await db
    .select()
    .from(s.orders)
    .where(eq(s.orders.id, input.orderId));
  if (!order || order.status !== "pending_payment")
    throw new PaymentStartFailed("order is not waiting for payment");
  const currency = order.currencyCode as CurrencyCode;
  if (!providerCapabilities[input.provider].currencies.includes(currency))
    throw new PaymentStartFailed(`${input.provider} cannot take ${currency}`);
  const items = await db
    .select()
    .from(s.orderItems)
    .where(eq(s.orderItems.orderId, order.id));

  // The lines the provider shows (and Stripe charges by) add up exactly to the order total: each
  // piece at what is paid after any discount, then delivery, then tax added on top of prices.
  const lines = items.flatMap((item) => {
    const name = item.variantTitle
      ? `${item.title} (${item.variantTitle})`
      : item.title;
    return (
      item.discountMinor > 0
        ? splitPaid(item.totalMinor, item.quantity)
        : [{ quantity: item.quantity, unitMinor: item.unitPriceMinor }]
    ).map((part) => ({ name, ...part }));
  });
  const addedTaxMinor =
    order.totalMinor -
    order.shippingMinor -
    lines.reduce((sum, line) => sum + line.unitMinor * line.quantity, 0);
  if (addedTaxMinor < 0)
    throw new PaymentStartFailed("order lines add up to more than its total");

  // Stop earlier unfinished attempts on this order, so the customer cannot pay twice.
  await stopOpenAttempts(db, order.id, resolve, null);

  const [counted] = await db
    .select({ attempts: sql<number>`count(*)::int` })
    .from(s.payments)
    .where(eq(s.payments.orderId, order.id));
  const attempts = counted?.attempts ?? 0;
  const callbackKey = newToken(24);
  const [payment] = await db
    .insert(s.payments)
    .values({
      orderId: order.id,
      provider: input.provider,
      environment: input.mode,
      amountMinor: order.totalMinor,
      currencyCode: currency,
      idempotencyKey: newToken(24),
      attempt: attempts + 1,
      callbackKeyHash: sha256(callbackKey),
    })
    .returning();
  await recordEvent(db, payment!, {
    type: "created",
    toStatus: "created",
    source: "system",
  });

  const base = input.baseUrl.replace(/\/+$/, "");
  const back = `${base}/${input.locale}/checkout/return/${payment!.id}?k=${encodeURIComponent(input.accessToken)}`;
  const hook = `p=${payment!.id}&k=${encodeURIComponent(callbackKey)}`;
  const address = order.shippingAddress;

  let started: StartResult;
  try {
    started = await adapter.start({
      paymentId: payment!.id,
      idempotencyKey: payment!.idempotencyKey,
      amountMinor: order.totalMinor,
      currency,
      locale: input.locale,
      maxInstallments: input.maxInstallments,
      order: {
        number: order.number,
        email: order.email,
        phone: order.phone,
        customerName: address?.fullName ?? order.email,
        items: lines,
        deliveryMinor: order.shippingMinor,
        deliveryLabel: input.deliveryLabel,
        addedTaxMinor,
        taxLabel: taxLabels[input.locale],
        address: address
          ? {
              line1: address.line1,
              line2: address.line2,
              city: address.city,
              region: address.region,
              postalCode: address.postalCode,
              countryCode: address.countryCode,
            }
          : null,
      },
      urls: {
        success: back,
        cancel: `${back}&result=cancel`,
        failure: `${back}&result=fail`,
        webhook: `${base}/api/payments/${input.provider}/webhook?${hook}`,
        returnHandler: `${base}/api/payments/${input.provider}/return?${hook}&l=${input.locale}&t=${encodeURIComponent(input.accessToken)}`,
      },
    });
    // The customer is sent to this address: only a secure web page is accepted.
    const url = httpsUrl(started.url);
    if (!url)
      throw new Error("the provider's payment page is not an https address");
    started = { ...started, url };
  } catch (error) {
    const message = error instanceof Error ? error.message : "start failed";
    await db
      .update(s.payments)
      .set({
        status: "failed",
        failureCode: "start_failed",
        failureMessage: message.slice(0, 300),
        updatedAt: new Date(),
      })
      .where(eq(s.payments.id, payment!.id));
    await recordEvent(db, payment!, {
      type: "start_failed",
      fromStatus: "created",
      toStatus: "failed",
      source: "system",
      data: { message: message.slice(0, 300) },
    });
    throw new PaymentStartFailed(message);
  }

  await db
    .update(s.payments)
    .set({
      status: "pending",
      providerPaymentId: started.providerPaymentId,
      providerData: started.providerData ?? {},
      updatedAt: new Date(),
    })
    .where(eq(s.payments.id, payment!.id));
  await recordEvent(db, payment!, {
    type: "started",
    fromStatus: "created",
    toStatus: "pending",
    source: "system",
  });
  return started.kind === "redirect"
    ? { kind: "redirect", url: started.url, paymentId: payment!.id }
    : {
        kind: "post",
        url: started.url,
        fields: started.fields,
        paymentId: payment!.id,
      };
}

/** Marks unfinished attempts cancelled and asks their providers to close them where possible. */
export async function stopOpenAttempts(
  db: Database,
  orderId: string,
  resolve: Resolver,
  except: string | null,
): Promise<void> {
  const open = await db
    .select()
    .from(s.payments)
    .where(
      and(
        eq(s.payments.orderId, orderId),
        inArray(s.payments.status, [...OPEN]),
      ),
    );
  for (const row of open) {
    if (row.id === except) continue;
    try {
      await resolve(row.provider as ProviderCode)?.cancel?.(stored(row));
    } catch {
      // The provider could not close it: if it is paid anyway, settle() records that.
    }
    const changed = await db
      .update(s.payments)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(
        and(eq(s.payments.id, row.id), inArray(s.payments.status, [...OPEN])),
      )
      .returning({ id: s.payments.id });
    if (changed.length > 0)
      await recordEvent(db, row, {
        type: "superseded",
        fromStatus: row.status,
        toStatus: "cancelled",
        source: "system",
      });
  }
}

/** Stops the payments of orders that a newer checkout replaced. */
export async function stopReplacedOrders(
  db: Database,
  orderIds: string[],
  resolve: Resolver,
): Promise<void> {
  for (const orderId of orderIds)
    await stopOpenAttempts(db, orderId, resolve, null);
}

// ---------- Settling: the only way a payment changes state ----------

type Source = "webhook" | "provider_query" | "system";

async function recordEvent(
  db: Database,
  payment: Pick<PaymentRow, "id" | "currencyCode">,
  event: {
    type: string;
    fromStatus?: string;
    toStatus?: string;
    amountMinor?: number;
    source: Source | "admin";
    webhookEventId?: string | null;
    actorUserId?: string | null;
    data?: Record<string, unknown>;
  },
): Promise<void> {
  await db.insert(s.paymentEvents).values({
    paymentId: payment.id,
    type: event.type,
    fromStatus: event.fromStatus ?? null,
    toStatus: event.toStatus ?? null,
    amountMinor: event.amountMinor ?? null,
    currencyCode: event.amountMinor !== undefined ? payment.currencyCode : null,
    source: event.source,
    webhookEventId: event.webhookEventId ?? null,
    actorUserId: event.actorUserId ?? null,
    data: event.data ?? null,
  });
}

export type SettleResult = {
  status: PaymentRow["status"];
  /** The order was marked paid by this call (send the confirmation once). */
  orderPaid: boolean;
  orderId: string;
  /** Money was taken that the store must give back (duplicate, or for an order that is gone). */
  needsRefund: boolean;
  /** This call changed the payment (false for news already known). */
  changed: boolean;
};

/**
 * Applies what a provider said to a payment. Safe to call again with the same news. A captured
 * verdict whose amount, currency or reference does not match the payment is not believed: the
 * payment is marked failed with the reason, and the order stays unpaid.
 */
export async function settle(
  db: Database,
  paymentId: string,
  verdict: Verdict,
  source: Source,
  webhookEventId: string | null = null,
): Promise<SettleResult> {
  return db.transaction(async (tx) => {
    const [payment] = await tx
      .select()
      .from(s.payments)
      .where(eq(s.payments.id, paymentId))
      .for("update");
    if (!payment) throw new Error("payment not found");
    const [order] = await tx
      .select()
      .from(s.orders)
      .where(eq(s.orders.id, payment.orderId))
      .for("update");
    const result: SettleResult = {
      status: payment.status,
      orderPaid: false,
      orderId: payment.orderId,
      needsRefund: false,
      changed: false,
    };
    const event = { webhookEventId, source } as const;

    // Our reference, where the provider echoes it, must be this payment.
    if (
      verdict.reference &&
      verdict.reference !== payment.id &&
      verdict.reference !== growReference(payment.id)
    ) {
      await recordEvent(tx, payment, {
        ...event,
        type: "reference_mismatch",
        data: { reference: verdict.reference.slice(0, 80) },
      });
      return result;
    }

    if (verdict.status === "captured") {
      if (isTaken(payment.status)) return result; // already known
      const amountOk =
        verdict.amountMinor === payment.amountMinor &&
        verdict.currency !== undefined &&
        verdict.currency.toUpperCase() === payment.currencyCode;
      if (!amountOk) {
        await tx
          .update(s.payments)
          .set({
            status: "failed",
            failureCode: "amount_mismatch",
            failureMessage: `provider reported ${verdict.amountMinor ?? "?"} ${verdict.currency ?? "?"}, expected ${payment.amountMinor} ${payment.currencyCode}`,
            updatedAt: new Date(),
          })
          .where(eq(s.payments.id, payment.id));
        await recordEvent(tx, payment, {
          ...event,
          type: "amount_mismatch",
          fromStatus: payment.status,
          toStatus: "failed",
          data: {
            reportedMinor: verdict.amountMinor ?? null,
            reportedCurrency: verdict.currency ?? null,
            needsReview: true,
          },
        });
        await auditSystem(tx, {
          action: "payment.amount_mismatch",
          actorType: "provider",
          entityType: "payment",
          entityId: payment.id,
          details: {
            order: order?.number,
            reported: verdict.amountMinor,
            expected: payment.amountMinor,
          },
        });
        result.status = "failed";
        result.changed = true;
        return result;
      }
      if (verdict.providerPaymentId && !payment.providerPaymentId) {
        // Tranzila's index is only known now; the unique key refuses one transaction for two payments.
        const [clash] = await tx
          .select({ id: s.payments.id })
          .from(s.payments)
          .where(
            and(
              eq(s.payments.provider, payment.provider),
              eq(s.payments.environment, payment.environment),
              eq(s.payments.providerPaymentId, verdict.providerPaymentId),
            ),
          );
        if (clash) {
          await recordEvent(tx, payment, {
            ...event,
            type: "reference_reused",
            data: { providerPaymentId: verdict.providerPaymentId },
          });
          return result;
        }
      }
      await tx
        .update(s.payments)
        .set({
          status: "captured",
          capturedMinor: payment.amountMinor,
          providerPaymentId:
            payment.providerPaymentId ?? verdict.providerPaymentId ?? null,
          providerData: {
            ...payment.providerData,
            ...(verdict.providerData ?? {}),
          },
          method: verdict.method ?? payment.method,
          cardBrand: verdict.cardBrand?.slice(0, 40) ?? payment.cardBrand,
          cardLast4: verdict.cardLast4 ?? payment.cardLast4,
          installments:
            verdict.installments && verdict.installments <= 36
              ? verdict.installments
              : payment.installments,
          failureCode: null,
          failureMessage: null,
          updatedAt: new Date(),
        })
        .where(eq(s.payments.id, payment.id));
      await recordEvent(tx, payment, {
        ...event,
        type: "captured",
        fromStatus: payment.status,
        toStatus: "captured",
        amountMinor: payment.amountMinor,
      });
      result.status = "captured";
      result.changed = true;
      if (!order) return result;

      if (order.status === "pending_payment") {
        await markPaid(tx, order.id);
        result.orderPaid = true;
      } else if (order.paymentStatus === "paid" || order.paidAt) {
        // Paid twice (two tabs, two providers): keep the record, flag it to be given back.
        await recordEvent(tx, payment, {
          ...event,
          type: "duplicate_capture",
          data: { needsRefund: true },
        });
        await auditSystem(tx, {
          action: "payment.duplicate_needs_refund",
          entityType: "order",
          entityId: order.id,
          details: { order: order.number, payment: payment.id },
        });
        result.needsRefund = true;
      } else {
        // The order expired or was replaced, but the customer paid: revive it if the pieces are
        // still there, otherwise flag the money to be given back.
        try {
          await tx.transaction(async (inner) => {
            const items = await inner
              .select({
                variantId: s.orderItems.variantId,
                quantity: s.orderItems.quantity,
              })
              .from(s.orderItems)
              .where(eq(s.orderItems.orderId, order.id));
            await reserveStock(
              inner,
              order.id,
              items
                .filter((item) => item.variantId)
                .map((item) => ({
                  variantId: item.variantId!,
                  quantity: item.quantity,
                })),
            );
            await inner
              .update(s.orders)
              .set({
                status: "pending_payment",
                cancelledAt: null,
                cancelReason: null,
              })
              .where(eq(s.orders.id, order.id));
            // It was paid at the discounted price: its coupon use and points are taken again.
            await retakeRewards(inner, order.id);
            await markPaid(inner, order.id);
          });
          result.orderPaid = true;
          await recordEvent(tx, payment, { ...event, type: "order_revived" });
        } catch {
          await tx
            .update(s.orders)
            .set({ paymentStatus: "paid", updatedAt: new Date() })
            .where(eq(s.orders.id, order.id));
          await recordEvent(tx, payment, {
            ...event,
            type: "captured_after_cancel",
            data: { needsRefund: true, orderStatus: order.status },
          });
          await auditSystem(tx, {
            action: "payment.after_cancel_needs_refund",
            entityType: "order",
            entityId: order.id,
            details: { order: order.number, payment: payment.id },
          });
          result.needsRefund = true;
        }
      }
      return result;
    }

    if (verdict.status === "failed" || verdict.status === "cancelled") {
      if (!isOpen(payment.status)) return result;
      await tx
        .update(s.payments)
        .set({
          status: verdict.status,
          failureCode: verdict.failureCode?.slice(0, 60) ?? null,
          failureMessage: verdict.failureMessage?.slice(0, 300) ?? null,
          updatedAt: new Date(),
        })
        .where(eq(s.payments.id, payment.id));
      await recordEvent(tx, payment, {
        ...event,
        type: verdict.status,
        fromStatus: payment.status,
        toStatus: verdict.status,
        data: verdict.failureCode ? { code: verdict.failureCode } : undefined,
      });
      result.status = verdict.status;
      result.changed = true;
      return result;
    }

    // pending / approved: note what the provider knows now, without changing the outcome.
    if (verdict.providerData && isOpen(payment.status))
      await tx
        .update(s.payments)
        .set({
          providerData: { ...payment.providerData, ...verdict.providerData },
          updatedAt: new Date(),
        })
        .where(eq(s.payments.id, payment.id));
    return result;
  });
}

/** Order paid: the hold becomes a sale and the bought pieces leave the bag. */
async function markPaid(db: Database, orderId: string): Promise<void> {
  await sellStock(db, orderId);
  await db
    .update(s.orders)
    .set({
      status: "paid",
      paymentStatus: "paid",
      paidAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(s.orders.id, orderId));
  await removeBoughtFromBag(db, orderId);
  await auditSystem(db, {
    action: "order.paid",
    entityType: "order",
    entityId: orderId,
  });
}

/** Runs after a payment is settled outside the transaction: provider acknowledgements, cleanup. */
async function afterSettle(
  db: Database,
  payment: PaymentRow,
  verdict: Verdict,
  result: SettleResult,
  resolve: Resolver,
  onPaid?: (orderId: string) => Promise<void>,
): Promise<void> {
  if (result.changed && result.status === "captured") {
    const adapter = resolve(payment.provider as ProviderCode);
    try {
      await adapter?.acknowledge?.(
        stored({
          ...payment,
          providerData: {
            ...payment.providerData,
            ...(verdict.providerData ?? {}),
          },
        }),
        verdict,
      );
    } catch {
      // Grow processes the payment even without the acknowledgement; it is retried on the next check.
    }
  }
  if (result.orderPaid) {
    await stopOpenAttempts(db, result.orderId, resolve, payment.id);
    await onPaid?.(result.orderId);
  }
}

// ---------- Asking the provider (return page, reconciliation) ----------

/**
 * Asks the provider where an unfinished payment stands and settles it. Used when the customer comes
 * back from the payment page (the redirect itself proves nothing) and by the reconciliation job.
 */
export async function refreshPayment(
  db: Database,
  paymentId: string,
  resolve: Resolver,
  options: {
    hint?: Record<string, string>;
    onPaid?: (orderId: string) => Promise<void>;
  } = {},
): Promise<PaymentRow["status"]> {
  const [payment] = await db
    .select()
    .from(s.payments)
    .where(eq(s.payments.id, paymentId));
  if (!payment) throw new Error("payment not found");
  if (!isOpen(payment.status)) return payment.status;
  const adapter = resolve(payment.provider as ProviderCode);
  if (!adapter) return payment.status;
  let verdict = await adapter.lookup(stored(payment), options.hint);
  if (verdict.status === "approved" && adapter.capture)
    verdict = await adapter.capture(stored(payment));
  const result = await settle(db, payment.id, verdict, "provider_query");
  await afterSettle(db, payment, verdict, result, resolve, options.onPaid);
  return result.status;
}

// ---------- Webhooks ----------

export type WebhookResult = { status: number; body: string };

/**
 * One provider message: checked (signature, or callback secret plus a lookup), stored once
 * (a repeat delivery is answered without acting again), then settled.
 */
export async function handleWebhook(
  db: Database,
  code: ProviderCode,
  mode: ProviderEnvironment,
  request: WebhookRequest,
  resolve: Resolver,
  onPaid?: (orderId: string) => Promise<void>,
): Promise<WebhookResult> {
  const adapter = resolve(code);
  if (!adapter) return { status: 404, body: "not configured" };
  let outcome;
  try {
    outcome = await adapter.parseWebhook(request);
  } catch (error) {
    // e.g. PayPal's signature service did not answer: ask PayPal to send it again later.
    return {
      status: 503,
      body: error instanceof ProviderError ? "try again" : "error",
    };
  }
  if (outcome.kind === "rejected")
    return { status: outcome.status, body: outcome.reason };

  // Find our payment before storing anything, and check the callback secret where there is one.
  let payment: PaymentRow | undefined;
  if (outcome.kind === "event") {
    if (outcome.paymentId && UUID.test(outcome.paymentId))
      [payment] = await db
        .select()
        .from(s.payments)
        .where(
          and(
            eq(s.payments.id, outcome.paymentId),
            eq(s.payments.provider, code),
          ),
        );
    if (!payment && outcome.providerPaymentId)
      [payment] = await db
        .select()
        .from(s.payments)
        .where(
          and(
            eq(s.payments.provider, code),
            eq(s.payments.environment, mode),
            eq(s.payments.providerPaymentId, outcome.providerPaymentId),
          ),
        );
    if (outcome.callbackKey !== undefined) {
      const expected = payment?.callbackKeyHash;
      if (!payment || !expected || sha256(outcome.callbackKey) !== expected)
        return { status: 401, body: "unknown callback" };
    }
  }

  const values = {
    provider: code,
    environment: mode,
    eventId: outcome.eventId.slice(0, 200),
    eventType: outcome.eventType.slice(0, 100),
    signatureValid: outcome.signatureValid,
    payload: outcome.payload,
    payloadSha256: sha256(request.rawBody),
  };
  const [inserted] = await db
    .insert(s.webhookEvents)
    .values({
      ...values,
      status: outcome.kind === "ignored" ? "ignored" : "received",
    })
    .onConflictDoNothing()
    .returning({ id: s.webhookEvents.id });
  let eventRowId = inserted?.id;
  if (!eventRowId) {
    const [existing] = await db
      .select({ id: s.webhookEvents.id, status: s.webhookEvents.status })
      .from(s.webhookEvents)
      .where(
        and(
          eq(s.webhookEvents.provider, code),
          eq(s.webhookEvents.environment, mode),
          eq(s.webhookEvents.eventId, values.eventId),
        ),
      );
    // Already handled: a repeat delivery or a replay changes nothing.
    if (
      !existing ||
      existing.status === "processed" ||
      existing.status === "ignored"
    )
      return { status: 200, body: "duplicate" };
    eventRowId = existing.id;
  }
  if (outcome.kind === "ignored") return { status: 200, body: "ignored" };

  const finish = (
    status: "processed" | "ignored" | "failed",
    error: string | null = null,
  ) =>
    db
      .update(s.webhookEvents)
      .set({
        status,
        error,
        attempts: sql`${s.webhookEvents.attempts} + 1`,
        processedAt: status === "failed" ? null : new Date(),
      })
      .where(eq(s.webhookEvents.id, eventRowId!));

  if (!payment) {
    await finish("ignored", "no matching payment");
    return { status: 200, body: "unknown payment" };
  }
  if (payment.environment !== mode) {
    await finish("ignored", "payment belongs to the other mode");
    return { status: 200, body: "other mode" };
  }
  try {
    let verdict: Verdict;
    let source: Source = "webhook";
    if (outcome.verdict) verdict = outcome.verdict;
    else {
      verdict = await adapter.lookup(stored(payment), outcome.lookupHint);
      source = "provider_query";
    }
    if (verdict.status === "approved" && adapter.capture) {
      if (!isOpen(payment.status)) {
        await finish("processed");
        return { status: 200, body: "ok" };
      }
      verdict = await adapter.capture(stored(payment));
      source = "provider_query";
    }
    const result = await settle(db, payment.id, verdict, source, eventRowId);
    await afterSettle(db, payment, verdict, result, resolve, onPaid);
    await finish("processed");
    return { status: 200, body: "ok" };
  } catch (error) {
    await finish(
      "failed",
      error instanceof Error ? error.message.slice(0, 300) : "failed",
    );
    // A 500 makes the provider send it again later.
    return { status: 500, body: "failed" };
  }
}

// ---------- Expiry and reconciliation ----------

/**
 * Unpaid orders past their time: ask each provider once more, then let the held pieces go. A payment
 * that still arrives later revives the order if the pieces are there, or is flagged for a refund.
 */
export async function expireOrders(
  db: Database,
  resolve: Resolver,
  now = new Date(),
): Promise<number> {
  const due = await db
    .select({ id: s.orders.id })
    .from(s.orders)
    .where(
      and(
        eq(s.orders.status, "pending_payment"),
        lt(s.orders.paymentExpiresAt, now),
      ),
    )
    .orderBy(asc(s.orders.paymentExpiresAt))
    .limit(25);
  let expired = 0;
  for (const { id } of due) {
    const open = await db
      .select({ id: s.payments.id })
      .from(s.payments)
      .where(
        and(eq(s.payments.orderId, id), inArray(s.payments.status, [...OPEN])),
      );
    for (const payment of open) {
      try {
        await refreshPayment(db, payment.id, resolve);
      } catch {
        // provider unreachable: expire anyway; a late payment is still caught by settle()
      }
    }
    const done = await db.transaction(async (tx) => {
      const [order] = await tx
        .select({ status: s.orders.status })
        .from(s.orders)
        .where(eq(s.orders.id, id))
        .for("update");
      if (order?.status !== "pending_payment") return false;
      await releaseStock(tx, id);
      await releaseRewards(tx, id);
      await tx
        .update(s.orders)
        .set({
          status: "expired",
          cancelledAt: new Date(),
          cancelReason: "payment not completed in time",
          updatedAt: new Date(),
        })
        .where(eq(s.orders.id, id));
      const stale = await tx
        .update(s.payments)
        .set({ status: "expired", updatedAt: new Date() })
        .where(
          and(
            eq(s.payments.orderId, id),
            inArray(s.payments.status, [...OPEN]),
          ),
        )
        .returning();
      for (const row of stale)
        await recordEvent(tx, row, {
          type: "expired",
          fromStatus: "pending",
          toStatus: "expired",
          source: "system",
        });
      return true;
    });
    if (done) expired++;
  }
  return expired;
}

/** Asks providers about payments still open after a few minutes (a webhook may have been lost). */
export async function reconcilePayments(
  db: Database,
  resolve: Resolver,
  onPaid?: (orderId: string) => Promise<void>,
): Promise<{ checked: number; expired: number }> {
  const open = await db
    .select({ id: s.payments.id })
    .from(s.payments)
    .where(
      and(
        inArray(s.payments.status, ["pending", "requires_action"]),
        sql`${s.payments.createdAt} < now() - interval '3 minutes'`,
        sql`${s.payments.createdAt} > now() - interval '3 days'`,
      ),
    )
    .orderBy(asc(s.payments.createdAt))
    .limit(25);
  for (const { id } of open) {
    try {
      await refreshPayment(db, id, resolve, { onPaid });
    } catch {
      // try again on the next run
    }
  }
  return { checked: open.length, expired: await expireOrders(db, resolve) };
}

// ---------- Refunds ----------

export class RefundRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RefundRefused";
  }
}

/**
 * Refunds all or part of a captured payment through its provider. Refunds never exceed what was
 * captured (checked here and by the database). Providers without an API refund (Tranzila) return
 * "manual": the refund is recorded as requested, to be made in the provider's back office.
 */
export async function refundPayment(
  db: Database,
  input: {
    paymentId: string;
    amountMinor: number;
    reason: string;
    actorUserId: string | null;
  },
  resolve: Resolver,
): Promise<{
  refundId: string;
  status: "succeeded" | "pending" | "failed" | "manual";
}> {
  const [payment] = await db
    .select()
    .from(s.payments)
    .where(eq(s.payments.id, input.paymentId));
  if (!payment || !isTaken(payment.status))
    throw new RefundRefused("payment was not captured");
  const pendingSum = await db
    .select({
      total: sql<number>`coalesce(sum(${s.refunds.amountMinor}), 0)::int`,
    })
    .from(s.refunds)
    .where(
      and(
        eq(s.refunds.paymentId, payment.id),
        inArray(s.refunds.status, ["requested", "pending"]),
      ),
    );
  const room =
    payment.capturedMinor - payment.refundedMinor - (pendingSum[0]?.total ?? 0);
  if (
    !Number.isInteger(input.amountMinor) ||
    input.amountMinor <= 0 ||
    input.amountMinor > room
  )
    throw new RefundRefused("amount is more than can be refunded");
  const adapter = resolve(payment.provider as ProviderCode);
  if (!adapter) throw new RefundRefused(`${payment.provider} is not set up`);
  const idempotencyKey = newToken(24);
  const [refund] = await db
    .insert(s.refunds)
    .values({
      paymentId: payment.id,
      orderId: payment.orderId,
      amountMinor: input.amountMinor,
      currencyCode: payment.currencyCode,
      reason: input.reason.slice(0, 300),
      idempotencyKey,
      createdByUserId: input.actorUserId,
    })
    .returning();
  let outcome;
  try {
    outcome = await adapter.refund(
      stored(payment),
      input.amountMinor,
      idempotencyKey,
    );
  } catch (error) {
    outcome = {
      status: "failed" as const,
      message: error instanceof Error ? error.message : "refund failed",
    };
  }
  if (outcome.status === "manual") {
    await db
      .update(s.refunds)
      .set({ failureMessage: "to be made in the provider's back office" })
      .where(eq(s.refunds.id, refund!.id));
    return { refundId: refund!.id, status: "manual" };
  }
  if (outcome.status === "failed") {
    await db
      .update(s.refunds)
      .set({
        status: "failed",
        failureMessage: outcome.message.slice(0, 300),
        completedAt: new Date(),
      })
      .where(eq(s.refunds.id, refund!.id));
    await recordEvent(db, payment, {
      type: "refund_failed",
      amountMinor: input.amountMinor,
      source: "admin",
      actorUserId: input.actorUserId,
      data: { message: outcome.message.slice(0, 300) },
    });
    return { refundId: refund!.id, status: "failed" };
  }
  await db
    .update(s.refunds)
    .set({ status: "pending", providerRefundId: outcome.providerRefundId })
    .where(eq(s.refunds.id, refund!.id));
  if (outcome.status === "succeeded")
    await completeRefund(db, refund!.id, input.actorUserId);
  return { refundId: refund!.id, status: outcome.status };
}

/** A refund the provider confirmed (or the owner made in a back office): amounts follow. */
export async function completeRefund(
  db: Database,
  refundId: string,
  actorUserId: string | null,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [refund] = await tx
      .select()
      .from(s.refunds)
      .where(eq(s.refunds.id, refundId))
      .for("update");
    if (!refund || refund.status === "succeeded") return;
    const [payment] = await tx
      .select()
      .from(s.payments)
      .where(eq(s.payments.id, refund.paymentId))
      .for("update");
    if (!payment) return;
    const refunded = payment.refundedMinor + refund.amountMinor;
    const full = refunded >= payment.capturedMinor;
    await tx
      .update(s.refunds)
      .set({ status: "succeeded", completedAt: new Date() })
      .where(eq(s.refunds.id, refund.id));
    await tx
      .update(s.payments)
      .set({
        refundedMinor: refunded,
        status: full ? "refunded" : "partially_refunded",
        updatedAt: new Date(),
      })
      .where(eq(s.payments.id, payment.id));
    await recordEvent(tx, payment, {
      type: full ? "refunded" : "partially_refunded",
      fromStatus: payment.status,
      toStatus: full ? "refunded" : "partially_refunded",
      amountMinor: refund.amountMinor,
      source: "admin",
      actorUserId,
    });
    const [order] = await tx
      .select()
      .from(s.orders)
      .where(eq(s.orders.id, payment.orderId));
    if (order && order.paidAt) {
      const totals = await tx
        .select({
          refunded: sql<number>`coalesce(sum(${s.payments.refundedMinor}), 0)::int`,
        })
        .from(s.payments)
        .where(eq(s.payments.orderId, order.id));
      const orderRefunded = totals[0]?.refunded ?? 0;
      await tx
        .update(s.orders)
        .set({
          paymentStatus:
            orderRefunded >= order.totalMinor
              ? "refunded"
              : "partially_refunded",
          updatedAt: new Date(),
        })
        .where(eq(s.orders.id, order.id));
    }
  });
}

export const isProviderCode = (value: string): value is ProviderCode =>
  value in providerCapabilities;

export const currencyOf = (value: string): CurrencyCode | null =>
  isCurrencyCode(value) ? value : null;
