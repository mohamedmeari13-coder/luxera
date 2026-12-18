import { randomInt } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { REFERRAL_CODE } from "./referral-link";
import {
  loyaltySettings,
  pointsEarned,
  type LoyaltySettings,
} from "./loyalty-settings";

/*
 * Points and coupon uses follow the order they belong to: held when the order is placed, given back
 * if it is never paid, taken again if a late payment revives it. Points are earned once an order is
 * paid and taken back in proportion when money is refunded. Every change is a ledger row.
 */

type Reason = (typeof s.loyaltyReasons)[number];

/**
 * Adds (or takes) points and records why. A repeated dedupe key changes nothing. Points taken never
 * push a balance below zero: only what is there is taken. Returns the points really applied.
 */
export async function addPoints(
  db: Database,
  entry: {
    userId: string;
    points: number;
    reason: Reason;
    orderId?: string | null;
    note?: string | null;
    dedupeKey?: string | null;
    staffId?: string | null;
  },
): Promise<number> {
  if (!Number.isInteger(entry.points) || entry.points === 0) return 0;
  // All or nothing, and the balance row locked while it changes (a savepoint inside a caller's transaction).
  return db.transaction(async (tx) => {
    await tx
      .insert(s.customerProfiles)
      .values({ userId: entry.userId })
      .onConflictDoNothing();
    const [profile] = await tx
      .select({ points: s.customerProfiles.loyaltyPoints })
      .from(s.customerProfiles)
      .where(eq(s.customerProfiles.userId, entry.userId))
      .for("update");
    const points =
      entry.points < 0
        ? -Math.min(-entry.points, profile?.points ?? 0)
        : entry.points;
    if (points === 0) return 0;
    const inserted = await tx
      .insert(s.loyaltyEntries)
      .values({
        userId: entry.userId,
        points,
        reason: entry.reason,
        orderId: entry.orderId ?? null,
        note: entry.note ?? null,
        dedupeKey: entry.dedupeKey ?? null,
        createdByUserId: entry.staffId ?? null,
      })
      .onConflictDoNothing()
      .returning({ id: s.loyaltyEntries.id });
    if (inserted.length === 0) return 0;
    await tx
      .update(s.customerProfiles)
      .set({
        loyaltyPoints: sql`${s.customerProfiles.loyaltyPoints} + ${points}`,
        updatedAt: new Date(),
      })
      .where(eq(s.customerProfiles.userId, entry.userId));
    return points;
  });
}

export class RewardRefused extends Error {
  override name = "RewardRefused";
}

/** Inside order placement: counts the coupon use and takes the points. */
export async function holdRewards(
  tx: Database,
  order: {
    id: string;
    userId: string | null;
    email: string;
    couponId: string | null;
    pointsUsed: number;
  },
): Promise<void> {
  if (order.couponId) {
    const [coupon] = await tx
      .select()
      .from(s.coupons)
      .where(eq(s.coupons.id, order.couponId))
      .for("update");
    if (
      !coupon ||
      (coupon.maxRedemptions !== null &&
        coupon.redeemedCount >= coupon.maxRedemptions)
    )
      throw new RewardRefused("coupon used up");
    await tx.insert(s.couponRedemptions).values({
      couponId: coupon.id,
      orderId: order.id,
      userId: order.userId,
      email: order.email,
    });
    await tx
      .update(s.coupons)
      .set({ redeemedCount: sql`${s.coupons.redeemedCount} + 1` })
      .where(eq(s.coupons.id, coupon.id));
  }
  if (order.pointsUsed > 0) {
    if (!order.userId) throw new RewardRefused("points need an account");
    const taken = await addPoints(tx, {
      userId: order.userId,
      points: -order.pointsUsed,
      reason: "order_spent",
      orderId: order.id,
      dedupeKey: `order:${order.id}:spent`,
    });
    if (-taken !== order.pointsUsed)
      throw new RewardRefused("not enough points");
  }
}

/** An unpaid order let go (expired, replaced or cancelled): the coupon use and points come back. */
export async function releaseRewards(
  tx: Database,
  orderId: string,
): Promise<void> {
  const freed = await tx
    .delete(s.couponRedemptions)
    .where(eq(s.couponRedemptions.orderId, orderId))
    .returning({ couponId: s.couponRedemptions.couponId });
  for (const row of freed)
    await tx
      .update(s.coupons)
      .set({
        redeemedCount: sql`greatest(${s.coupons.redeemedCount} - 1, 0)`,
      })
      .where(eq(s.coupons.id, row.couponId));
  const [order] = await tx
    .select({ userId: s.orders.userId, pointsUsed: s.orders.pointsUsed })
    .from(s.orders)
    .where(eq(s.orders.id, orderId));
  if (order?.userId && order.pointsUsed > 0)
    await addPoints(tx, {
      userId: order.userId,
      points: order.pointsUsed,
      reason: "spend_returned",
      orderId,
      dedupeKey: `order:${orderId}:returned`,
    });
}

/**
 * A late payment revived the order: it was paid at the discounted price, so the coupon use and the
 * points are taken again, as far as they still can be (a coupon's limit is not exceeded).
 */
export async function retakeRewards(
  tx: Database,
  orderId: string,
): Promise<void> {
  const [order] = await tx
    .select()
    .from(s.orders)
    .where(eq(s.orders.id, orderId));
  if (!order) return;
  if (order.couponCode) {
    const [coupon] = await tx
      .select()
      .from(s.coupons)
      .where(eq(s.coupons.code, order.couponCode))
      .for("update");
    if (coupon) {
      const added = await tx
        .insert(s.couponRedemptions)
        .values({
          couponId: coupon.id,
          orderId,
          userId: order.userId,
          email: order.email,
        })
        .onConflictDoNothing()
        .returning({ id: s.couponRedemptions.id });
      if (
        added.length > 0 &&
        (coupon.maxRedemptions === null ||
          coupon.redeemedCount < coupon.maxRedemptions)
      )
        await tx
          .update(s.coupons)
          .set({ redeemedCount: sql`${s.coupons.redeemedCount} + 1` })
          .where(eq(s.coupons.id, coupon.id));
    }
  }
  if (order.userId && order.pointsUsed > 0)
    await addPoints(tx, {
      userId: order.userId,
      points: -order.pointsUsed,
      reason: "order_spent",
      orderId,
      dedupeKey: `order:${orderId}:respent`,
    });
}

/** Paid pieces in the base currency: what the customer paid for them after discounts. */
function paidBaseMinor(order: typeof s.orders.$inferSelect): number {
  const goods = order.subtotalMinor - order.discountMinor;
  const rate = order.exchangeRate ? Number(order.exchangeRate) : 1;
  return rate > 0 ? Math.floor(goods / rate) : 0;
}

/** Once an order is paid: its points, and the referral rewards if it is a referred customer's first. */
export async function rewardPaidOrder(
  db: Database,
  orderId: string,
  settingsIn?: LoyaltySettings,
): Promise<{ earned: number; referral: boolean }> {
  const settings = settingsIn ?? (await loyaltySettings(db));
  const [order] = await db
    .select()
    .from(s.orders)
    .where(eq(s.orders.id, orderId));
  const outcome = { earned: 0, referral: false };
  if (!order?.userId || !order.paidAt) return outcome;
  const since = (at: string | null | undefined) =>
    !at || order.paidAt! >= new Date(at);
  if (settings.enabled && since(settings.enabledAt)) {
    const points = pointsEarned(paidBaseMinor(order), settings);
    if (points > 0)
      outcome.earned = await addPoints(db, {
        userId: order.userId,
        points,
        reason: "order_earned",
        orderId,
        dedupeKey: `order:${orderId}:earned`,
      });
  }
  if (settings.referralsEnabled && since(settings.referralsEnabledAt)) {
    const [profile] = await db
      .select({ referrer: s.customerProfiles.referredByUserId })
      .from(s.customerProfiles)
      .where(eq(s.customerProfiles.userId, order.userId));
    if (profile?.referrer) {
      const [paid] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(s.orders)
        .where(
          and(
            eq(s.orders.userId, order.userId),
            sql`${s.orders.paidAt} IS NOT NULL`,
            sql`${s.orders.paidAt} < ${order.paidAt}`,
          ),
        );
      if ((paid?.n ?? 0) === 0) {
        const rewarded = await addPoints(db, {
          userId: profile.referrer,
          points: settings.referrerPoints,
          reason: "referral_reward",
          orderId,
          dedupeKey: `referral:${order.userId}:reward`,
        });
        await addPoints(db, {
          userId: order.userId,
          points: settings.refereePoints,
          reason: "referral_welcome",
          orderId,
          dedupeKey: `referral:${order.userId}:welcome`,
        });
        outcome.referral = rewarded > 0;
      }
    }
  }
  return outcome;
}

/**
 * Money given back: the points earned on the order are taken back in the same proportion, and the
 * points spent on it are returned in that proportion too.
 */
export async function settleRefundPoints(
  db: Database,
  refundId: string,
): Promise<void> {
  const [refund] = await db
    .select()
    .from(s.refunds)
    .where(eq(s.refunds.id, refundId));
  if (!refund || refund.status !== "succeeded") return;
  const [order] = await db
    .select()
    .from(s.orders)
    .where(eq(s.orders.id, refund.orderId));
  if (!order?.userId || order.totalMinor <= 0) return;
  const share = Math.min(1, refund.amountMinor / order.totalMinor);
  const entries = await db
    .select({
      reason: s.loyaltyEntries.reason,
      points: s.loyaltyEntries.points,
    })
    .from(s.loyaltyEntries)
    .where(eq(s.loyaltyEntries.orderId, order.id));
  const sum = (reason: Reason) =>
    entries
      .filter((entry) => entry.reason === reason)
      .reduce((total, entry) => total + entry.points, 0);
  const earned = sum("order_earned");
  const reversed = -sum("refund_reversed");
  const back = Math.min(Math.round(earned * share), earned - reversed);
  if (back > 0)
    await addPoints(db, {
      userId: order.userId,
      points: -back,
      reason: "refund_reversed",
      orderId: order.id,
      dedupeKey: `refund:${refund.id}:reversed`,
    });
  // Points still spent on this order: taken, minus any already given back.
  const stillSpent = -sum("order_spent") - sum("spend_returned");
  const toReturn = Math.min(
    Math.round(order.pointsUsed * share),
    Math.max(0, stillSpent),
  );
  if (toReturn > 0)
    await addPoints(db, {
      userId: order.userId,
      points: toReturn,
      reason: "spend_returned",
      orderId: order.id,
      dedupeKey: `refund:${refund.id}:returned`,
    });
}

// ---------------------------------------------------------------- referrals

const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** The customer's own referral code, made the first time it is asked for. */
export async function referralCodeFor(
  db: Database,
  userId: string,
): Promise<string> {
  await db.insert(s.customerProfiles).values({ userId }).onConflictDoNothing();
  for (let attempt = 0; attempt < 6; attempt++) {
    const [profile] = await db
      .select({ code: s.customerProfiles.referralCode })
      .from(s.customerProfiles)
      .where(eq(s.customerProfiles.userId, userId));
    if (profile?.code) return profile.code;
    const code = Array.from(
      { length: 8 },
      () => CODE_LETTERS[randomInt(CODE_LETTERS.length)],
    ).join("");
    try {
      await db
        .update(s.customerProfiles)
        .set({ referralCode: code })
        .where(
          and(
            eq(s.customerProfiles.userId, userId),
            sql`${s.customerProfiles.referralCode} IS NULL`,
          ),
        );
    } catch {
      // Taken by someone else: try another.
    }
  }
  throw new Error("could not make a referral code");
}

/**
 * Links a new account to the customer who referred it. Only once, never to oneself, and only for an
 * account with no paid order yet.
 */
export async function attachReferral(
  db: Database,
  userId: string,
  code: string,
): Promise<boolean> {
  const clean = code.trim().toUpperCase();
  if (!REFERRAL_CODE.test(clean)) return false;
  const [referrer] = await db
    .select({ userId: s.customerProfiles.userId })
    .from(s.customerProfiles)
    .where(eq(s.customerProfiles.referralCode, clean));
  if (!referrer || referrer.userId === userId) return false;
  const [paid] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.orders)
    .where(
      and(eq(s.orders.userId, userId), sql`${s.orders.paidAt} IS NOT NULL`),
    );
  if ((paid?.n ?? 0) > 0) return false;
  await db.insert(s.customerProfiles).values({ userId }).onConflictDoNothing();
  const updated = await db
    .update(s.customerProfiles)
    .set({ referredByUserId: referrer.userId })
    .where(
      and(
        eq(s.customerProfiles.userId, userId),
        sql`${s.customerProfiles.referredByUserId} IS NULL`,
      ),
    )
    .returning({ userId: s.customerProfiles.userId });
  return updated.length > 0;
}

export async function pointsHistory(db: Database, userId: string, limit = 30) {
  return db
    .select({
      id: s.loyaltyEntries.id,
      points: s.loyaltyEntries.points,
      reason: s.loyaltyEntries.reason,
      note: s.loyaltyEntries.note,
      createdAt: s.loyaltyEntries.createdAt,
      orderNumber: s.orders.number,
    })
    .from(s.loyaltyEntries)
    .leftJoin(s.orders, eq(s.orders.id, s.loyaltyEntries.orderId))
    .where(eq(s.loyaltyEntries.userId, userId))
    .orderBy(desc(s.loyaltyEntries.createdAt))
    .limit(limit);
}

/** How many people a customer referred, and how many of them have ordered. */
export async function referralCounts(db: Database, userId: string) {
  const [row] = await db
    .select({
      joined: sql<number>`count(*)::int`,
      ordered: sql<number>`count(*) filter (where exists (select 1 from "loyalty_entries" where "loyalty_entries"."dedupe_key" = 'referral:' || "customer_profiles"."user_id" || ':reward'))::int`,
    })
    .from(s.customerProfiles)
    .where(eq(s.customerProfiles.referredByUserId, userId));
  return { joined: row?.joined ?? 0, ordered: row?.ordered ?? 0 };
}

/**
 * The background job's safety net: points for orders paid, and refunds settled, in the last week
 * (a webhook may have marked them while the server was busy). Every entry is deduplicated.
 */
export async function rewardSweep(db: Database): Promise<number> {
  const settings = await loyaltySettings(db);
  if (!settings.enabled && !settings.referralsEnabled) return 0;
  const paid = await db
    .select({ id: s.orders.id })
    .from(s.orders)
    .where(
      and(
        sql`${s.orders.userId} IS NOT NULL`,
        sql`${s.orders.paidAt} > now() - interval '7 days'`,
        sql`NOT EXISTS (SELECT 1 FROM "loyalty_entries" WHERE "loyalty_entries"."dedupe_key" = 'order:' || "orders"."id" || ':earned')`,
      ),
    )
    .limit(200);
  let done = 0;
  for (const order of paid) {
    const outcome = await rewardPaidOrder(db, order.id, settings);
    if (outcome.earned > 0 || outcome.referral) done++;
  }
  const refunds = await db
    .select({ id: s.refunds.id })
    .from(s.refunds)
    .where(
      and(
        eq(s.refunds.status, "succeeded"),
        sql`${s.refunds.completedAt} > now() - interval '7 days'`,
      ),
    )
    .limit(200);
  for (const refund of refunds) await settleRefundPoints(db, refund.id);
  return done;
}
