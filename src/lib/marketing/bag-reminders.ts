import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { isLocale } from "@/i18n/config";
import { enqueue } from "@/lib/messages/outbox";

/*
 * Reminders for bags left behind. Only a shopper who ticked "remind me once by email" at checkout
 * gets one, a few hours after they last touched the bag, and only once per bag. The link in it
 * brings the bag back in any browser (/bag/return), and its stop link cancels the reminder.
 */

export const BAG_REMINDER_KEY = "marketing.bagReminders";

export const bagReminderSchema = z.object({
  enabled: z.boolean(),
  /** Hours after the last change to the bag. */
  delayHours: z.number().int().min(1).max(72),
});

export type BagReminderSettings = z.infer<typeof bagReminderSchema>;

export const bagRemindersDefault: BagReminderSettings = {
  enabled: true,
  delayHours: 3,
};

/** A bag left longer than this is not reminded any more: the moment has passed. */
const STALE_DAYS = 7;

export async function bagReminderSettings(
  db: Database,
): Promise<BagReminderSettings> {
  const [row] = await db
    .select({ value: s.systemSettings.value })
    .from(s.systemSettings)
    .where(eq(s.systemSettings.key, BAG_REMINDER_KEY));
  const parsed = bagReminderSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : bagRemindersDefault;
}

/** Queues the reminders that are due. Returns how many were queued. */
export async function queueBagReminders(
  db: Database,
  now = new Date(),
): Promise<number> {
  const settings = await bagReminderSettings(db);
  if (!settings.enabled) return 0;
  const due = await db
    .select({
      id: s.carts.id,
      userId: s.carts.userId,
      locale: s.carts.locale,
      email: s.carts.recoveryEmail,
    })
    .from(s.carts)
    .where(
      and(
        eq(s.carts.status, "active"),
        sql`${s.carts.recoveryEmail} IS NOT NULL`,
        sql`${s.carts.recoveryEmailSentAt} IS NULL`,
        sql`${s.carts.updatedAt} <= ${new Date(now.getTime() - settings.delayHours * 3_600_000)}`,
        sql`${s.carts.updatedAt} > ${new Date(now.getTime() - STALE_DAYS * 86_400_000)}`,
        sql`EXISTS (SELECT 1 FROM "cart_items" WHERE "cart_items"."cart_id" = "carts"."id")`,
        sql`NOT EXISTS (SELECT 1 FROM "orders" WHERE "orders"."cart_id" = "carts"."id" AND "orders"."paid_at" IS NOT NULL)`,
      ),
    )
    .limit(200);
  let queued = 0;
  for (const cart of due) {
    // Claimed first, so two job runs at once queue it once.
    const claimed = await db
      .update(s.carts)
      .set({ recoveryEmailSentAt: now })
      .where(
        and(
          eq(s.carts.id, cart.id),
          sql`${s.carts.recoveryEmailSentAt} IS NULL`,
        ),
      )
      .returning({ id: s.carts.id });
    if (claimed.length === 0 || !cart.email) continue;
    const id = await enqueue(db, {
      template: "cartReminder",
      channel: "email",
      recipient: cart.email,
      userId: cart.userId,
      locale: isLocale(cart.locale) ? cart.locale : "en",
      refs: { cartId: cart.id },
      dedupeKey: `cart-reminder:${cart.id}`,
    });
    if (id) queued++;
  }
  return queued;
}

export const BAG_PAGE = 40;

/** Bags with pieces in them, most recently touched first, for the panel. */
export async function listUnfinishedBags(
  db: Database,
  filter: { page?: number; days?: number },
) {
  const page = Math.max(1, filter.page ?? 1);
  const since = new Date(Date.now() - (filter.days ?? 30) * 86_400_000);
  const where = and(
    eq(s.carts.status, "active"),
    sql`${s.carts.updatedAt} > ${since}`,
    sql`EXISTS (SELECT 1 FROM "cart_items" WHERE "cart_items"."cart_id" = "carts"."id")`,
  );
  // The pieces at today's price in the bag's own currency (a sale price while it runs).
  const value = sql<number>`coalesce((
    SELECT sum(ci.quantity * CASE
      WHEN vp.sale_price_minor IS NOT NULL
        AND (vp.sale_starts_at IS NULL OR vp.sale_starts_at <= now())
        AND (vp.sale_ends_at IS NULL OR vp.sale_ends_at > now())
      THEN vp.sale_price_minor ELSE vp.price_minor END)
    FROM "cart_items" ci
    JOIN "variant_prices" vp ON vp.variant_id = ci.variant_id AND vp.currency_code = "carts"."currency_code"
    WHERE ci.cart_id = "carts"."id"), 0)::int`;
  const pieces = sql<number>`(SELECT coalesce(sum(quantity), 0) FROM "cart_items" WHERE "cart_items"."cart_id" = "carts"."id")::int`;
  const [rows, [count], [totals]] = await Promise.all([
    db
      .select({
        id: s.carts.id,
        currencyCode: s.carts.currencyCode,
        locale: s.carts.locale,
        updatedAt: s.carts.updatedAt,
        checkoutEmail: s.carts.checkoutEmail,
        recoveryEmail: s.carts.recoveryEmail,
        recoveryEmailSentAt: s.carts.recoveryEmailSentAt,
        userId: s.carts.userId,
        customerEmail: s.users.email,
        customerName: s.users.name,
        pieces,
        valueMinor: value,
      })
      .from(s.carts)
      .leftJoin(s.users, eq(s.users.id, s.carts.userId))
      .where(where)
      .orderBy(desc(s.carts.updatedAt))
      .limit(BAG_PAGE)
      .offset((page - 1) * BAG_PAGE),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(s.carts)
      .where(where),
    db
      .select({
        reminded: sql<number>`count(*) filter (where ${s.carts.recoveryEmailSentAt} > ${since})::int`,
        // Bags reminded that went on to a paid order.
        recovered: sql<number>`count(*) filter (where ${s.carts.recoveryEmailSentAt} > ${since} and exists (select 1 from "orders" o where o.cart_id = "carts"."id" and o.paid_at > "carts"."recovery_email_sent_at"))::int`,
      })
      .from(s.carts),
  ]);
  return {
    rows,
    total: count?.n ?? 0,
    page,
    reminded: totals?.reminded ?? 0,
    recovered: totals?.recovered ?? 0,
  };
}
