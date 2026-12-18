import "server-only";
import { and, eq, gt, notExists, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { isLocale, type Locale } from "@/i18n/config";
import { env } from "@/lib/env";
import {
  appEnv,
  smtpSettings,
  testRecipients,
  twilioSettings,
  whatsappSettings,
} from "./config";
import { finishCampaigns } from "@/lib/admin/messages";
import { deliverDue, enqueue, type Delivery } from "./outbox";
import {
  smtpTransport,
  twilioTransport,
  whatsappTransport,
  type Transport,
} from "./transports";

/*
 * The outbox wired to this server's settings, and the store's events that send messages. Sending
 * never holds up a payment, a parcel or a refund: each event queues its messages, tries them once
 * at once, and the background job retries what did not go.
 */

let cached: { key: string; transports: Delivery["transports"] } | undefined;

function transports(): Delivery["transports"] {
  const smtp = smtpSettings().settings;
  const twilio = twilioSettings().settings;
  const whatsapp = whatsappSettings().settings;
  // Rebuilt only when the settings change (a mail connection pool is worth keeping).
  const key = JSON.stringify([smtp, twilio, whatsapp, env().APP_URL]);
  if (cached?.key === key) return cached.transports;
  const built: Partial<Record<"email" | "sms" | "whatsapp", Transport>> = {};
  if (smtp) built.email = smtpTransport(smtp);
  const https = env().APP_URL.startsWith("https://");
  if (twilio)
    built.sms = twilioTransport(
      twilio,
      https ? `${env().APP_URL}/api/messages/twilio` : null,
    );
  if (whatsapp) built.whatsapp = whatsappTransport(whatsapp);
  cached = { key, transports: built };
  return built;
}

export function currentDelivery(): Delivery {
  const built = transports();
  return {
    transports: built,
    providers: { email: "smtp", sms: "twilio", whatsapp: "whatsapp" },
    env: appEnv(),
    testRecipients: testRecipients(),
    appUrl: env().APP_URL,
  };
}

/** Which channels can reach customers from this server (a service, or the local outbox). */
export function channelsAvailable(): Record<
  "email" | "sms" | "whatsapp",
  boolean
> {
  const delivery = currentDelivery();
  const local = delivery.env === "local" || delivery.env === "test";
  return {
    email: local || Boolean(delivery.transports.email),
    sms: local || Boolean(delivery.transports.sms),
    whatsapp: local || Boolean(delivery.transports.whatsapp),
  };
}

async function sendQueued(db: Database, ids: Array<string | null>) {
  const list = ids.filter((id): id is string => Boolean(id));
  if (list.length === 0) return;
  try {
    await deliverDue(db, currentDelivery(), { ids: list, limit: list.length });
  } catch (error) {
    // The background job will try again.
    console.error("message delivery failed", error);
  }
}

const localeOf = (value: string | null | undefined): Locale =>
  value && isLocale(value) ? value : "en";

type OrderRow = typeof s.orders.$inferSelect;

/** The phone channel the customer chose for this order's updates, if any. */
function phoneUpdates(order: OrderRow) {
  const phone = order.shippingAddress?.phone;
  return order.updatesChannel && phone
    ? { channel: order.updatesChannel, phone }
    : null;
}

async function orderEvent(
  db: Database,
  order: OrderRow,
  template: "orderConfirmed" | "orderShipped" | "orderDelivered",
  key: string,
  refs: Record<string, string>,
) {
  const locale = localeOf(order.locale);
  const ids = [
    await enqueue(db, {
      template,
      channel: "email",
      recipient: order.email,
      locale,
      userId: order.userId,
      orderId: order.id,
      refs,
      dedupeKey: key,
    }),
  ];
  const phone = phoneUpdates(order);
  if (phone)
    ids.push(
      await enqueue(db, {
        template,
        channel: phone.channel,
        recipient: phone.phone,
        locale,
        userId: order.userId,
        orderId: order.id,
        refs,
        dedupeKey: `${key}:${phone.channel}`,
      }),
    );
  await sendQueued(db, ids);
}

/** Order and payment confirmed: once per order. */
export async function notifyOrderPaid(db: Database, orderId: string) {
  try {
    const [order] = await db
      .select()
      .from(s.orders)
      .where(eq(s.orders.id, orderId));
    if (!order) return;
    await orderEvent(
      db,
      order,
      "orderConfirmed",
      `order:${order.id}:confirmed`,
      {
        orderId: order.id,
      },
    );
  } catch (error) {
    console.error("order confirmation not queued", error);
  }
}

/** A parcel left or arrived: once per parcel and kind. Returns are not announced. */
export async function notifyShipment(
  db: Database,
  shipmentId: string,
  kind: "shipped" | "delivered",
) {
  try {
    const [row] = await db
      .select({ shipment: s.shipments, order: s.orders })
      .from(s.shipments)
      .innerJoin(s.orders, eq(s.orders.id, s.shipments.orderId))
      .where(eq(s.shipments.id, shipmentId));
    if (!row || row.shipment.isReturn) return;
    await orderEvent(
      db,
      row.order,
      kind === "shipped" ? "orderShipped" : "orderDelivered",
      `shipment:${shipmentId}:${kind}`,
      { shipmentId },
    );
  } catch (error) {
    console.error("shipping message not queued", error);
  }
}

/** A refund went through: once per refund. */
export async function notifyRefund(db: Database, refundId: string) {
  try {
    const [row] = await db
      .select({ refund: s.refunds, order: s.orders })
      .from(s.refunds)
      .innerJoin(s.orders, eq(s.orders.id, s.refunds.orderId))
      .where(eq(s.refunds.id, refundId));
    if (!row || row.refund.status !== "succeeded") return;
    const id = await enqueue(db, {
      template: "refundIssued",
      channel: "email",
      recipient: row.order.email,
      locale: localeOf(row.order.locale),
      userId: row.order.userId,
      orderId: row.order.id,
      refs: { refundId },
      dedupeKey: `refund:${refundId}`,
    });
    await sendQueued(db, [id]);
  } catch (error) {
    console.error("refund message not queued", error);
  }
}

/**
 * Refunds a provider confirmed later (by webhook or a back office) are announced by the
 * background job: any refund completed in the last week without its message.
 */
export async function notifyMissingRefunds(db: Database): Promise<number> {
  const missing = await db
    .select({ id: s.refunds.id })
    .from(s.refunds)
    .where(
      and(
        eq(s.refunds.status, "succeeded"),
        gt(s.refunds.completedAt, sql`now() - interval '7 days'`),
        notExists(
          db
            .select({ one: sql`1` })
            .from(s.notifications)
            .where(
              eq(
                s.notifications.dedupeKey,
                sql`'refund:' || ${s.refunds.id}::text`,
              ),
            ),
        ),
      ),
    )
    .limit(20);
  for (const refund of missing) await notifyRefund(db, refund.id);
  return missing.length;
}

/** After a customer confirms their email address. */
export async function notifyWelcome(
  db: Database,
  user: { id: string; email: string; locale: Locale },
) {
  try {
    const id = await enqueue(db, {
      template: "welcome",
      channel: "email",
      recipient: user.email,
      locale: user.locale,
      userId: user.id,
      dedupeKey: `welcome:${user.id}`,
    });
    await sendQueued(db, [id]);
  } catch (error) {
    console.error("welcome message not queued", error);
  }
}

/** For the background job: everything due, including retries. */
export async function deliverOutbox(db: Database) {
  const result = await deliverDue(db, currentDelivery(), { limit: 200 });
  await finishCampaigns(db);
  return result;
}

export { sendQueued };
