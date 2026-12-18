import { and, asc, desc, eq, inArray, lte, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { isLocale, type Locale } from "@/i18n/config";
import { localizePath } from "@/i18n/negotiate";
import { formatMoney } from "@/lib/money/format";
import type { CurrencyCode } from "@/lib/money/currencies";
import { newToken, sha256 } from "@/lib/security/tokens";
import {
  carrierCapabilities,
  isCarrierCode,
  trackingLink,
} from "@/lib/shipping/capabilities";
import { signValue } from "@/lib/staff/secrets";
import { businessSchema, BUSINESS_KEY } from "@/lib/tax/settings";
import { normalizeRecipient, type AppEnv } from "./config";
import { renderEmail } from "./email-layout";
import {
  renderTemplate,
  templateInfo,
  type Channel,
  type Context,
  type Rendered,
  type TemplateData,
  type TemplateName,
} from "./templates";
import type { Outgoing, SendResult, Transport } from "./transports";
import { bagReminderAllowed, marketingAllowed } from "./consent";

/*
 * The outbox. Every message is a row first (queued), then goes out (sent), and the service's
 * reports move it on (delivered, read) or stop it (failed). A failure that may pass (a busy server,
 * a timeout) is tried again later, up to five times; a final refusal (unknown address, invalid
 * number) is not.
 *
 * A queued row holds references (which order, which parcel), never the message: the words and any
 * link are made when it goes out, so a retry gets a fresh link and nothing secret rests in the
 * database. What is kept afterwards is the subject and text without the links. Only the local
 * outbox on a developer machine keeps the links, so flows can be clicked through.
 */

export const LOCAL_OUTBOX = "local-outbox";
export const HIDDEN_LINK = "(link not kept)";

export type Transports = Partial<Record<Channel, Transport>>;

export type Delivery = {
  transports: Transports;
  env: AppEnv;
  testRecipients: Set<string>;
  appUrl: string;
  /** The name each channel's service goes by in the log: "smtp", "twilio", "whatsapp". */
  providers: Partial<Record<Channel, string>>;
};

type Row = typeof s.notifications.$inferSelect;
export type Refs = {
  orderId?: string;
  shipmentId?: string;
  refundId?: string;
  cartId?: string;
  subscriptionId?: string;
  campaignId?: string;
  /** A staff alert's words (lib/monitoring/staff-alerts). */
  alertText?: string;
};

/** Seconds to wait after the 1st, 2nd, 3rd and 4th failed try. */
const RETRY_AFTER = [60, 5 * 60, 30 * 60, 2 * 60 * 60];
/** A row still "sending" after this long was interrupted (the server stopped mid-way). */
const STALE_SENDING_MS = 15 * 60_000;

export type Route =
  | { kind: "send"; transport: Transport; provider: string }
  | { kind: "outbox" }
  | { kind: "skip"; reason: string };

/** Where a message goes: its service, the local outbox (developer machine), or nowhere yet. */
export function routeFor(
  delivery: Delivery,
  channel: Channel,
  recipient: string,
): Route {
  const transport = delivery.transports[channel];
  const local = delivery.env === "local" || delivery.env === "test";
  if (
    transport &&
    (delivery.env === "production" ||
      delivery.testRecipients.has(normalizeRecipient(recipient)))
  )
    return {
      kind: "send",
      transport,
      provider: delivery.providers[channel] ?? channel,
    };
  if (local) return { kind: "outbox" };
  return {
    kind: "skip",
    reason: transport
      ? "Held back: this is not the production server and the recipient is not in MESSAGES_TEST_RECIPIENTS."
      : `No ${channel === "email" ? "email" : channel === "sms" ? "SMS" : "WhatsApp"} service is connected.`,
  };
}

/* ------------------------------------------------------------------------------- queueing -- */

export type EnqueueInput = {
  template: TemplateName;
  channel: Channel;
  recipient: string;
  locale: Locale;
  userId?: string | null;
  orderId?: string | null;
  campaignId?: string | null;
  refs?: Refs;
  dedupeKey?: string;
};

/** Queues a message; null when one with the same dedupe key exists already. */
export async function enqueue(
  db: Database,
  input: EnqueueInput,
): Promise<string | null> {
  const info = templateInfo[input.template];
  if (!info.channels.includes(input.channel))
    throw new Error(`${input.template} has no ${input.channel} version`);
  const [row] = await db
    .insert(s.notifications)
    .values({
      userId: input.userId ?? null,
      orderId: input.orderId ?? null,
      campaignId: input.campaignId ?? null,
      channel: input.channel,
      purpose: info.purpose,
      template: input.template,
      locale: input.locale,
      recipient: normalizeRecipient(input.recipient),
      payload: { refs: input.refs ?? {} },
      dedupeKey: input.dedupeKey,
    })
    .onConflictDoNothing()
    .returning({ id: s.notifications.id });
  return row?.id ?? null;
}

/* -------------------------------------------------------------------------- what to say -- */

export async function brandName(db: Database): Promise<string> {
  const [row] = await db
    .select({ value: s.systemSettings.value })
    .from(s.systemSettings)
    .where(eq(s.systemSettings.key, "brand"));
  const named = (row?.value as { name?: unknown } | undefined)?.name;
  return typeof named === "string" && named.trim() ? named.trim() : "LUXÉRA";
}

/** The business's postal address, one line, for email footers. */
export async function footerAddress(
  db: Database,
  locale: Locale,
): Promise<string | undefined> {
  const [row] = await db
    .select({ value: s.systemSettings.value })
    .from(s.systemSettings)
    .where(eq(s.systemSettings.key, BUSINESS_KEY));
  const parsed = businessSchema.safeParse(row?.value);
  if (!parsed.success) return undefined;
  const b = parsed.data;
  const country =
    new Intl.DisplayNames([locale], { type: "region" }).of(b.countryCode) ??
    b.countryCode;
  return [b.legalName, b.line1, `${b.postalCode} ${b.city}`.trim(), country]
    .filter(Boolean)
    .join(", ");
}

const LINK_DAYS = 400;

/** A fresh link that opens the order without signing in. Only its hash is kept. */
async function orderLink(
  db: Database,
  delivery: Delivery,
  order: { id: string; number: string },
  locale: Locale,
  purpose: string,
): Promise<string> {
  const token = newToken(24);
  await db.insert(s.orderAccessLinks).values({
    orderId: order.id,
    tokenHash: sha256(token),
    purpose,
    expiresAt: new Date(Date.now() + LINK_DAYS * 24 * 3600_000),
  });
  return `${delivery.appUrl}${localizePath(locale, `/order/${order.number}`)}?k=${token}`;
}

/** Stops every marketing message to one person: "u:<user id>" or "s:<newsletter subscription id>". */
export function unsubscribeLink(
  appUrl: string,
  locale: Locale,
  who: string,
): string {
  const params = new URLSearchParams({
    t: who,
    k: signValue("unsubscribe", who),
  });
  return `${appUrl}${localizePath(locale, "/unsubscribe")}?${params}`;
}

/** The same, for the one-click header mail programs use (RFC 8058): a POST without a page. */
export function oneClickUnsubscribe(appUrl: string, who: string): string {
  const params = new URLSearchParams({
    t: who,
    k: signValue("unsubscribe", who),
  });
  return `${appUrl}/api/messages/unsubscribe?${params}`;
}

export function newsletterConfirmLink(
  appUrl: string,
  locale: Locale,
  subscriptionId: string,
  requestedAt: Date,
): string {
  const params = new URLSearchParams({
    s: subscriptionId,
    k: signValue("newsletter", `${subscriptionId}:${requestedAt.getTime()}`),
  });
  return `${appUrl}${localizePath(locale, "/newsletter/confirm")}?${params}`;
}

export function cartLink(appUrl: string, locale: Locale, cartId: string) {
  const params = new URLSearchParams({
    c: cartId,
    k: signValue("cart", cartId),
  });
  return `${appUrl}${localizePath(locale, "/bag/return")}?${params}`;
}

type Prepared =
  | { ok: true; rendered: Rendered; context: Context; oneClick?: string }
  | { ok: false; reason: string };

/** Who a marketing message is for, for its unsubscribe link. A bag reminder's stops just that bag. */
async function marketingWho(db: Database, row: Row): Promise<string | null> {
  if (row.template === "cartReminder") {
    const cartId = ((row.payload as { refs?: Refs }).refs ?? {}).cartId;
    return cartId ? `c:${cartId}` : null;
  }
  if (row.userId) return `u:${row.userId}`;
  const [sub] = await db
    .select({ id: s.newsletterSubscriptions.id })
    .from(s.newsletterSubscriptions)
    .where(eq(s.newsletterSubscriptions.email, row.recipient));
  return sub ? `s:${sub.id}` : null;
}

/** Gathers the facts for a queued message and makes its words and links. */
export async function prepare(
  db: Database,
  delivery: Delivery,
  row: Row,
): Promise<Prepared> {
  const locale: Locale = isLocale(row.locale) ? row.locale : "en";
  const refs = ((row.payload as { refs?: Refs }).refs ?? {}) as Refs;
  const context: Context = {
    brand: await brandName(db),
    address: await footerAddress(db, locale),
  };
  let oneClick: string | undefined;
  if (templateInfo[row.template as TemplateName]?.purpose === "marketing") {
    const who = await marketingWho(db, row);
    if (!who)
      return { ok: false, reason: "No consent record for this recipient." };
    context.unsubscribeUrl = unsubscribeLink(delivery.appUrl, locale, who);
    oneClick = oneClickUnsubscribe(delivery.appUrl, who);
  }
  const done = <T extends TemplateName>(
    name: T,
    data: TemplateData[T],
  ): Prepared => ({
    ok: true,
    rendered: renderTemplate(name, locale, context, data),
    context,
    oneClick,
  });
  const money = (minor: number, currency: string) =>
    formatMoney(minor, currency as CurrencyCode, locale);

  switch (row.template as TemplateName) {
    case "welcome":
      return done("welcome", {
        shopUrl: `${delivery.appUrl}${localizePath(locale, "/")}`,
      });
    case "test":
      return done("test", {});
    case "staffAlert":
      if (!refs.alertText) return { ok: false, reason: "No alert given." };
      return done("staffAlert", {
        text: refs.alertText,
        url: `${delivery.appUrl}/admin/security`,
      });
    case "orderConfirmed": {
      if (!refs.orderId) return { ok: false, reason: "No order given." };
      const [order] = await db
        .select()
        .from(s.orders)
        .where(eq(s.orders.id, refs.orderId));
      if (!order) return { ok: false, reason: "The order no longer exists." };
      const items = await db
        .select({
          title: s.orderItems.title,
          variantTitle: s.orderItems.variantTitle,
          quantity: s.orderItems.quantity,
        })
        .from(s.orderItems)
        .where(eq(s.orderItems.orderId, order.id))
        .orderBy(asc(s.orderItems.title));
      return done("orderConfirmed", {
        number: order.number,
        amount: money(order.totalMinor, order.currencyCode),
        saved:
          order.discountMinor + order.shippingDiscountMinor > 0
            ? money(
                order.discountMinor + order.shippingDiscountMinor,
                order.currencyCode,
              )
            : null,
        url: await orderLink(db, delivery, order, locale, "confirmation"),
        lines: items.map((item) => ({
          quantity: item.quantity,
          title: item.variantTitle
            ? `${item.title} (${item.variantTitle})`
            : item.title,
        })),
      });
    }
    case "orderShipped":
    case "orderDelivered": {
      if (!refs.shipmentId) return { ok: false, reason: "No parcel given." };
      const [found] = await db
        .select({ shipment: s.shipments, order: s.orders })
        .from(s.shipments)
        .innerJoin(s.orders, eq(s.orders.id, s.shipments.orderId))
        .where(eq(s.shipments.id, refs.shipmentId));
      if (!found) return { ok: false, reason: "The parcel no longer exists." };
      const { shipment, order } = found;
      const carrier = isCarrierCode(shipment.carrierCode)
        ? carrierCapabilities[shipment.carrierCode].name
        : shipment.carrierCode;
      const kind = row.template === "orderShipped" ? "shipped" : "delivered";
      const url = await orderLink(db, delivery, order, locale, kind);
      if (row.template === "orderDelivered")
        return done("orderDelivered", { number: order.number, carrier, url });
      return done("orderShipped", {
        number: order.number,
        carrier,
        tracking: shipment.trackingNumber ?? "",
        trackUrl:
          shipment.trackingNumber && isCarrierCode(shipment.carrierCode)
            ? trackingLink(shipment.carrierCode, shipment.trackingNumber).url
            : undefined,
        url,
      });
    }
    case "refundIssued": {
      if (!refs.refundId) return { ok: false, reason: "No refund given." };
      const [found] = await db
        .select({ refund: s.refunds, order: s.orders })
        .from(s.refunds)
        .innerJoin(s.orders, eq(s.orders.id, s.refunds.orderId))
        .where(eq(s.refunds.id, refs.refundId));
      if (!found) return { ok: false, reason: "The refund no longer exists." };
      return done("refundIssued", {
        number: found.order.number,
        amount: money(found.refund.amountMinor, found.refund.currencyCode),
        url: await orderLink(db, delivery, found.order, locale, "refund"),
      });
    }
    case "newsletterConfirm": {
      if (!refs.subscriptionId)
        return { ok: false, reason: "No subscription given." };
      const [sub] = await db
        .select()
        .from(s.newsletterSubscriptions)
        .where(eq(s.newsletterSubscriptions.id, refs.subscriptionId));
      if (!sub || sub.status !== "pending")
        return { ok: false, reason: "The subscription is no longer waiting." };
      return done("newsletterConfirm", {
        url: newsletterConfirmLink(
          delivery.appUrl,
          locale,
          sub.id,
          sub.requestedAt,
        ),
      });
    }
    case "cartReminder": {
      if (!refs.cartId) return { ok: false, reason: "No bag given." };
      const lines = await db
        .select({
          quantity: s.cartItems.quantity,
          title: s.productTranslations.title,
        })
        .from(s.cartItems)
        .innerJoin(
          s.productVariants,
          eq(s.productVariants.id, s.cartItems.variantId),
        )
        .innerJoin(
          s.productTranslations,
          and(
            eq(s.productTranslations.productId, s.productVariants.productId),
            eq(s.productTranslations.locale, locale),
          ),
        )
        .where(eq(s.cartItems.cartId, refs.cartId));
      if (lines.length === 0)
        return { ok: false, reason: "The bag is empty now." };
      return done("cartReminder", {
        url: cartLink(delivery.appUrl, locale, refs.cartId),
        lines,
      });
    }
    case "campaign": {
      if (!refs.campaignId) return { ok: false, reason: "No campaign given." };
      const [campaign] = await db
        .select()
        .from(s.marketingCampaigns)
        .where(eq(s.marketingCampaigns.id, refs.campaignId));
      if (!campaign || campaign.status === "cancelled")
        return { ok: false, reason: "The campaign was cancelled." };
      const content = campaign.content;
      // The customer's language, else English, else whichever version was written.
      const pick = <T>(versions?: Partial<Record<Locale, T>>) =>
        versions?.[locale] ??
        versions?.en ??
        Object.values(versions ?? {}).find(Boolean);
      const mail = pick(content.email);
      return done("campaign", {
        subject: mail?.subject ?? campaign.name,
        paragraphs: (mail?.body ?? "")
          .split(/\n\s*\n/)
          .map((p) => p.replace(/\s+/g, " ").trim())
          .filter(Boolean),
        action:
          mail?.buttonLabel && mail.buttonUrl
            ? { label: mail.buttonLabel, url: mail.buttonUrl }
            : undefined,
        smsText: pick(content.sms),
        whatsappTemplate: content.whatsappTemplate,
      });
    }
    default:
      return {
        ok: false,
        reason:
          "This message carried a one-time link and cannot be sent again.",
      };
  }
}

/** The service-shaped message for one channel, or null when the template has no such version. */
export function outgoing(
  channel: Channel,
  recipient: string,
  locale: Locale,
  prepared: Extract<Prepared, { ok: true }>,
): Outgoing | null {
  const { rendered, context } = prepared;
  if (channel === "email") {
    if (!rendered.email) return null;
    const mail = renderEmail(rendered.email, locale, context.brand);
    return {
      channel,
      to: recipient,
      ...mail,
      unsubscribeUrl: prepared.oneClick,
    };
  }
  if (channel === "sms")
    return rendered.sms ? { channel, to: recipient, text: rendered.sms } : null;
  return rendered.whatsapp
    ? {
        channel,
        to: recipient,
        template: rendered.whatsapp.template,
        language: rendered.whatsapp.language ?? locale,
        params: rendered.whatsapp.params,
      }
    : null;
}

const linkPattern = /https?:\/\/\S+/g;

/** What the log keeps of a sent message: its words with the links taken out. */
export function logged(
  rendered: Rendered,
  channel: Channel,
  keepLinks: boolean,
): Record<string, unknown> {
  const hide = (text: string) =>
    keepLinks ? text : text.replace(linkPattern, HIDDEN_LINK);
  if (channel === "email" && rendered.email) {
    const mail = rendered.email;
    return {
      subject: mail.subject,
      paragraphs: mail.paragraphs.map(hide),
      details: mail.details?.map(hide),
      action: mail.action
        ? {
            label: mail.action.label,
            url: keepLinks ? mail.action.url : HIDDEN_LINK,
          }
        : undefined,
      unsubscribe: mail.unsubscribe
        ? {
            label: mail.unsubscribe.label,
            url: keepLinks ? mail.unsubscribe.url : HIDDEN_LINK,
          }
        : undefined,
    };
  }
  if (channel === "sms" && rendered.sms) return { text: hide(rendered.sms) };
  if (channel === "whatsapp" && rendered.whatsapp)
    return {
      template: rendered.whatsapp.template,
      params: rendered.whatsapp.params.map(hide),
    };
  return {};
}

/* ------------------------------------------------------------------------------ sending -- */

export type Outcome = "sent" | "outbox" | "retry" | "failed" | "cancelled";

async function finish(
  db: Database,
  row: Row,
  update: Partial<typeof s.notifications.$inferInsert>,
) {
  await db
    .update(s.notifications)
    .set({ ...update, updatedAt: new Date() })
    .where(eq(s.notifications.id, row.id));
}

/** Sends one claimed row (status "sending", attempt already counted). */
async function processRow(
  db: Database,
  delivery: Delivery,
  row: Row,
): Promise<Outcome> {
  const refs = (row.payload as { refs?: Refs }).refs ?? {};
  const channel = row.channel as Channel;
  // A bag reminder's consent is the box ticked on that bag; other marketing needs consent to offers.
  const allowed =
    row.template === "cartReminder"
      ? await bagReminderAllowed(db, refs.cartId, row.recipient)
      : row.purpose !== "marketing" || (await marketingAllowed(db, row));
  if (!allowed) {
    await finish(db, row, {
      status: "cancelled",
      lastError: "Consent was withdrawn before it was sent.",
    });
    return "cancelled";
  }
  const prepared = await prepare(db, delivery, row);
  if (!prepared.ok) {
    await finish(db, row, { status: "cancelled", lastError: prepared.reason });
    return "cancelled";
  }
  const locale: Locale = isLocale(row.locale) ? row.locale : "en";
  const message = outgoing(channel, row.recipient, locale, prepared);
  if (!message) {
    await finish(db, row, {
      status: "failed",
      lastError: `This message has no ${channel} version.`,
    });
    return "failed";
  }
  const route = routeFor(delivery, channel, row.recipient);
  if (route.kind === "skip") {
    await finish(db, row, {
      status: "cancelled",
      lastError: route.reason,
      payload: { refs, ...logged(prepared.rendered, channel, false) },
    });
    return "cancelled";
  }
  if (route.kind === "outbox") {
    await finish(db, row, {
      status: "sent",
      provider: LOCAL_OUTBOX,
      sentAt: new Date(),
      lastError: null,
      payload: { refs, ...logged(prepared.rendered, channel, true) },
    });
    return "outbox";
  }
  const result: SendResult = await route.transport(message);
  if (result.ok) {
    await finish(db, row, {
      status: "sent",
      provider: route.provider,
      providerMessageId: result.id ?? null,
      sentAt: new Date(),
      lastError: null,
      payload: { refs, ...logged(prepared.rendered, channel, false) },
    });
    return "sent";
  }
  const final = result.permanent || row.attempts >= row.maxAttempts;
  await finish(db, row, {
    status: final ? "failed" : "queued",
    provider: route.provider,
    lastError: result.error,
    nextAttemptAt: final
      ? row.nextAttemptAt
      : new Date(
          Date.now() +
            (RETRY_AFTER[Math.min(row.attempts, RETRY_AFTER.length) - 1] ??
              RETRY_AFTER[RETRY_AFTER.length - 1]!) *
              1000,
        ),
  });
  return final ? "failed" : "retry";
}

/** Claims queued rows that are due (or the given ones), marking each attempt. */
async function claim(
  db: Database,
  limit: number,
  ids?: string[],
): Promise<Row[]> {
  const due = db
    .select({ id: s.notifications.id })
    .from(s.notifications)
    .where(
      and(
        eq(s.notifications.status, "queued"),
        lte(s.notifications.nextAttemptAt, new Date()),
        ids && ids.length ? inArray(s.notifications.id, ids) : undefined,
      ),
    )
    .orderBy(asc(s.notifications.nextAttemptAt))
    .limit(limit)
    .for("update", { skipLocked: true });
  return db
    .update(s.notifications)
    .set({
      status: "sending",
      attempts: sql`${s.notifications.attempts} + 1`,
      updatedAt: new Date(),
    })
    .where(inArray(s.notifications.id, due))
    .returning();
}

export type RunResult = Record<Outcome, number> & { recovered: number };

/** Sends what is due: the background job calls this, and events call it for their own rows. */
export async function deliverDue(
  db: Database,
  delivery: Delivery,
  options: { limit?: number; ids?: string[] } = {},
): Promise<RunResult> {
  const result: RunResult = {
    sent: 0,
    outbox: 0,
    retry: 0,
    failed: 0,
    cancelled: 0,
    recovered: 0,
  };
  if (!options.ids) {
    // A server stopped mid-send: try again if tries are left. The service may have taken it, so
    // the log says so for staff checking a duplicate.
    const stale = await db
      .update(s.notifications)
      .set({
        status: sql`CASE WHEN ${s.notifications.attempts} >= ${s.notifications.maxAttempts} THEN 'failed' ELSE 'queued' END`,
        lastError: "Interrupted while sending; tried again.",
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(s.notifications.status, "sending"),
          lte(
            s.notifications.updatedAt,
            new Date(Date.now() - STALE_SENDING_MS),
          ),
        ),
      )
      .returning({ id: s.notifications.id });
    result.recovered = stale.length;
  }
  const rows = await claim(db, options.limit ?? 50, options.ids);
  for (const row of rows) {
    try {
      result[await processRow(db, delivery, row)] += 1;
    } catch (error) {
      await finish(db, row, {
        status: row.attempts >= row.maxAttempts ? "failed" : "queued",
        lastError:
          `Could not prepare: ${error instanceof Error ? error.message : String(error)}`.slice(
            0,
            300,
          ),
        nextAttemptAt: new Date(Date.now() + 5 * 60_000),
      });
      result.failed += 1;
    }
  }
  return result;
}

/* ------------------------------------------------------------------- one-time messages -- */

/**
 * Messages that carry a one-time secret (a sign-up link, a password link, a phone code) are sent
 * at once and never queued: the secret exists only in memory, so the log keeps the words without
 * it, and a failure is final (the customer asks again).
 */
export async function sendDirect<T extends TemplateName>(
  db: Database,
  delivery: Delivery,
  input: {
    template: T;
    channel: Channel;
    recipient: string;
    locale: Locale;
    userId?: string | null;
    data: TemplateData[T];
  },
): Promise<"sent" | "unavailable" | "failed"> {
  const recipient = normalizeRecipient(input.recipient);
  const route = routeFor(delivery, input.channel, recipient);
  if (route.kind === "skip") return "unavailable";
  const context: Context = {
    brand: await brandName(db),
    address: await footerAddress(db, input.locale),
  };
  const rendered = renderTemplate(
    input.template,
    input.locale,
    context,
    input.data,
  );
  const base = {
    userId: input.userId ?? null,
    channel: input.channel,
    purpose: templateInfo[input.template].purpose,
    template: input.template,
    locale: input.locale,
    recipient,
    attempts: 1,
  } as const;
  if (route.kind === "outbox") {
    await db.insert(s.notifications).values({
      ...base,
      payload: { direct: true, ...logged(rendered, input.channel, true) },
      status: "sent",
      provider: LOCAL_OUTBOX,
      sentAt: new Date(),
    });
    return "sent";
  }
  const message = outgoing(input.channel, recipient, input.locale, {
    ok: true,
    rendered,
    context,
  });
  if (!message) return "unavailable";
  const result = await route.transport(message);
  await db.insert(s.notifications).values({
    ...base,
    payload: { direct: true, ...logged(rendered, input.channel, false) },
    status: result.ok ? "sent" : "failed",
    provider: route.provider,
    providerMessageId: result.ok ? (result.id ?? null) : null,
    lastError: result.ok ? null : result.error,
    sentAt: result.ok ? new Date() : null,
  });
  return result.ok ? "sent" : "failed";
}

/* ---------------------------------------------------------------------- service reports -- */

const reportRank: Record<string, number> = { sent: 1, delivered: 2, read: 3 };

/** A delivery report from a service: moves the row forward, never back. */
export async function applyReport(
  db: Database,
  report: {
    provider: string;
    providerMessageId: string;
    status: "sent" | "delivered" | "read" | "failed";
    error?: string;
    at?: Date;
  },
): Promise<boolean> {
  const [row] = await db
    .select()
    .from(s.notifications)
    .where(
      and(
        eq(s.notifications.provider, report.provider),
        eq(s.notifications.providerMessageId, report.providerMessageId),
      ),
    );
  if (!row) return false;
  const current = reportRank[row.status] ?? 0;
  if (report.status === "failed") {
    if (current >= 2) return true; // already delivered: a late failure report changes nothing
    await finish(db, row, {
      status: "failed",
      lastError: report.error ?? "The service reported a failure.",
    });
    return true;
  }
  if ((reportRank[report.status] ?? 0) <= current) return true;
  await finish(db, row, {
    status: report.status,
    deliveredAt:
      report.status === "delivered" || report.status === "read"
        ? (row.deliveredAt ?? report.at ?? new Date())
        : row.deliveredAt,
  });
  return true;
}

/* -------------------------------------------------------------------------- staff tools -- */

export class MessageRefused extends Error {
  override name = "MessageRefused";
}

/** Queues a failed or held message again, from the first try. */
export async function retryMessage(db: Database, id: string): Promise<void> {
  const [row] = await db
    .select()
    .from(s.notifications)
    .where(eq(s.notifications.id, id));
  if (!row) throw new MessageRefused("That message no longer exists.");
  if ((row.payload as { direct?: boolean }).direct)
    throw new MessageRefused(
      "This message carried a one-time link or code, which is not kept. The customer can ask for a new one.",
    );
  if (row.status !== "failed" && row.status !== "cancelled")
    throw new MessageRefused(
      "Only a failed or held message can be sent again.",
    );
  await finish(db, row, {
    status: "queued",
    attempts: 0,
    nextAttemptAt: new Date(),
    lastError: null,
  });
}

export async function cancelMessage(db: Database, id: string): Promise<void> {
  const updated = await db
    .update(s.notifications)
    .set({
      status: "cancelled",
      lastError: "Cancelled by staff.",
      updatedAt: new Date(),
    })
    .where(
      and(eq(s.notifications.id, id), eq(s.notifications.status, "queued")),
    )
    .returning({ id: s.notifications.id });
  if (updated.length === 0)
    throw new MessageRefused("Only a message still waiting can be cancelled.");
}

export type MessageFilter = {
  status?: string;
  channel?: string;
  template?: string;
  search?: string;
  page?: number;
};

export const MESSAGE_PAGE = 50;

/** The message log for the panel, newest first. */
export async function messageLog(db: Database, filter: MessageFilter) {
  const where = and(
    filter.status
      ? eq(s.notifications.status, filter.status as Row["status"])
      : undefined,
    filter.channel
      ? eq(s.notifications.channel, filter.channel as Row["channel"])
      : undefined,
    filter.template ? eq(s.notifications.template, filter.template) : undefined,
    filter.search
      ? sql`${s.notifications.recipient} ILIKE ${`%${filter.search.replace(/[%_\\]/g, "\\$&")}%`}`
      : undefined,
  );
  const page = Math.max(1, filter.page ?? 1);
  const [rows, [count]] = await Promise.all([
    db
      .select()
      .from(s.notifications)
      .where(where)
      .orderBy(desc(s.notifications.createdAt))
      .limit(MESSAGE_PAGE)
      .offset((page - 1) * MESSAGE_PAGE),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(s.notifications)
      .where(where),
  ]);
  return { rows, total: count?.n ?? 0, page };
}

/** Counts by status over the last 30 days, for the panel. */
export async function messageCounts(db: Database) {
  const rows = await db
    .select({
      status: s.notifications.status,
      n: sql<number>`count(*)::int`,
    })
    .from(s.notifications)
    .where(sql`${s.notifications.createdAt} > now() - interval '30 days'`)
    .groupBy(s.notifications.status);
  return Object.fromEntries(rows.map((row) => [row.status, row.n])) as Partial<
    Record<Row["status"], number>
  >;
}
