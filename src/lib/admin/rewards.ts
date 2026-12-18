import { and, asc, desc, eq, inArray, ne, or, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { couponKinds } from "@/db/schema/commerce";
import { auditStaff } from "@/lib/audit";
import { normalizeCode } from "@/lib/marketing/discounts";
import { addPoints } from "@/lib/marketing/loyalty";
import {
  LOYALTY_KEY,
  loyaltySchema,
  loyaltySettings,
  type LoyaltySettings,
} from "@/lib/marketing/loyalty-settings";
import {
  baseCurrency,
  isCurrencyCode,
  minorUnits,
  type CurrencyCode,
} from "@/lib/money/currencies";
import { writeSetting } from "@/lib/tax/settings";

/*
 * The panel's side of discounts and rewards: discount codes, flash sales (sale prices set on many
 * pieces at once, for a window, and taken off again in one step), the points programme and referral
 * settings, and a staff adjustment of a customer's points. What the shopper gets is worked out in
 * lib/marketing; this file only writes what staff decided, and records who did it.
 */

export class RewardsRefused extends Error {
  override name = "RewardsRefused";
  constructor(
    message: string,
    readonly field?: string,
  ) {
    super(message);
  }
}

export type CouponKind = (typeof couponKinds)[number];

export type CouponDraft = {
  code: string;
  description: string;
  kind: CouponKind;
  /** 1500 = 15%. */
  percentBps: number | null;
  amountMinor: number | null;
  currencyCode: CurrencyCode | null;
  minSubtotalMinor: number | null;
  maxRedemptions: number | null;
  maxPerCustomer: number;
  categoryIds: string[];
  productIds: string[];
  excludeSaleItems: boolean;
  marketCodes: string[];
  startsAt: Date | null;
  endsAt: Date | null;
  isActive: boolean;
};

const CODE = /^[A-Z0-9_-]{3,32}$/;

/** "15" or "12.5" (percent) → 1500 or 1250. */
export function percentToBps(raw: string): number | null {
  const clean = raw.replace(/[\s%]/g, "").replace(",", ".");
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(clean)) return null;
  const bps = Math.round(Number(clean) * 100);
  return bps >= 1 && bps <= 10000 ? bps : null;
}

/** Checks a code's settings; every refusal names the field it is about. */
export function checkCouponDraft(draft: CouponDraft): CouponDraft {
  const code = normalizeCode(draft.code);
  if (!CODE.test(code))
    throw new RewardsRefused(
      "Codes are 3 to 32 letters, digits, - or _, with no spaces.",
      "code",
    );
  if (draft.description.length > 200)
    throw new RewardsRefused(
      "Keep the note under 200 characters.",
      "description",
    );
  if (!couponKinds.includes(draft.kind))
    throw new RewardsRefused("Choose what the code gives.", "kind");
  if (draft.kind === "percent" && draft.percentBps === null)
    throw new RewardsRefused(
      "Fill in the percentage: a number from 0.01 to 100.",
      "percent",
    );
  if (draft.kind === "fixed" && (!draft.amountMinor || !draft.currencyCode))
    throw new RewardsRefused(
      "Fill in the amount the code takes off.",
      "amount",
    );
  if (draft.maxRedemptions !== null && draft.maxRedemptions < 1)
    throw new RewardsRefused(
      "Leave the total uses empty for no limit, or give 1 or more.",
      "maxRedemptions",
    );
  if (draft.maxPerCustomer < 1)
    throw new RewardsRefused(
      "Each customer must be able to use it at least once.",
      "maxPerCustomer",
    );
  if (draft.startsAt && draft.endsAt && draft.endsAt <= draft.startsAt)
    throw new RewardsRefused("The end must come after the start.", "endsAt");
  return {
    ...draft,
    code,
    percentBps: draft.kind === "percent" ? draft.percentBps : null,
    amountMinor: draft.kind === "fixed" ? draft.amountMinor : null,
    currencyCode:
      draft.kind === "fixed" || draft.minSubtotalMinor
        ? (draft.currencyCode ?? baseCurrency)
        : null,
  };
}

/** Creates or changes a discount code. Returns its id. */
export async function saveCoupon(
  db: Database,
  id: string | null,
  input: CouponDraft,
  actorUserId: string,
): Promise<string> {
  const draft = checkCouponDraft(input);
  const [clash] = await db
    .select({ id: s.coupons.id })
    .from(s.coupons)
    .where(
      id
        ? and(eq(s.coupons.code, draft.code), ne(s.coupons.id, id))
        : eq(s.coupons.code, draft.code),
    );
  if (clash)
    throw new RewardsRefused(
      `There is already a code ${draft.code}. Choose another.`,
      "code",
    );
  const values = {
    code: draft.code,
    description: draft.description,
    kind: draft.kind,
    percentBps: draft.percentBps,
    amountMinor: draft.amountMinor,
    currencyCode: draft.currencyCode,
    minSubtotalMinor: draft.minSubtotalMinor,
    maxRedemptions: draft.maxRedemptions,
    maxPerCustomer: draft.maxPerCustomer,
    appliesTo: {
      ...(draft.categoryIds.length > 0 && { categoryIds: draft.categoryIds }),
      ...(draft.productIds.length > 0 && { productIds: draft.productIds }),
      ...(draft.excludeSaleItems && { excludeSaleItems: true }),
    },
    marketCodes: draft.marketCodes.length > 0 ? draft.marketCodes : null,
    startsAt: draft.startsAt,
    endsAt: draft.endsAt,
    isActive: draft.isActive,
  };
  if (!id) {
    const [row] = await db
      .insert(s.coupons)
      .values({ ...values, createdByUserId: actorUserId })
      .returning({ id: s.coupons.id });
    await auditStaff(db, {
      action: "coupon.created",
      actorUserId,
      entityType: "coupon",
      entityId: row!.id,
      after: { code: draft.code, kind: draft.kind },
    });
    return row!.id;
  }
  const [before] = await db
    .select()
    .from(s.coupons)
    .where(eq(s.coupons.id, id));
  if (!before) throw new RewardsRefused("This code no longer exists.");
  if (
    draft.maxRedemptions !== null &&
    draft.maxRedemptions < before.redeemedCount
  )
    throw new RewardsRefused(
      `It has already been used ${before.redeemedCount} times: the total can't be lower.`,
      "maxRedemptions",
    );
  if (before.redeemedCount > 0 && before.code !== draft.code)
    throw new RewardsRefused(
      "This code has been used, so its letters stay as they are. Create a new code instead.",
      "code",
    );
  await db
    .update(s.coupons)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(s.coupons.id, id));
  await auditStaff(db, {
    action: "coupon.updated",
    actorUserId,
    entityType: "coupon",
    entityId: id,
    before: { code: before.code, isActive: before.isActive },
    after: { code: draft.code, isActive: draft.isActive },
  });
  return id;
}

export async function setCouponActive(
  db: Database,
  id: string,
  isActive: boolean,
  actorUserId: string,
): Promise<string> {
  const [row] = await db
    .update(s.coupons)
    .set({ isActive, updatedAt: new Date() })
    .where(eq(s.coupons.id, id))
    .returning({ code: s.coupons.code });
  if (!row) throw new RewardsRefused("This code no longer exists.");
  await auditStaff(db, {
    action: isActive ? "coupon.switched_on" : "coupon.switched_off",
    actorUserId,
    entityType: "coupon",
    entityId: id,
  });
  return row.code;
}

export const COUPON_PAGE = 30;

export async function listCoupons(
  db: Database,
  filter: { q?: string; page?: number },
) {
  const page = Math.max(1, filter.page ?? 1);
  const where = filter.q
    ? sql`${s.coupons.code} ILIKE ${`%${filter.q.replace(/[%_\\]/g, "\\$&")}%`}`
    : undefined;
  const [rows, [count]] = await Promise.all([
    db
      .select()
      .from(s.coupons)
      .where(where)
      .orderBy(desc(s.coupons.createdAt))
      .limit(COUPON_PAGE)
      .offset((page - 1) * COUPON_PAGE),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(s.coupons)
      .where(where),
  ]);
  return { rows, total: count?.n ?? 0, page };
}

/** A code with what it has brought in: paid orders, the amount they took off, and recent uses. */
export async function couponDetail(db: Database, id: string) {
  const [coupon] = await db
    .select()
    .from(s.coupons)
    .where(eq(s.coupons.id, id));
  if (!coupon) return null;
  const uses = await db
    .select({
      number: s.orders.number,
      status: s.orders.status,
      currencyCode: s.orders.currencyCode,
      discountMinor: s.orders.discountMinor,
      pointsValueMinor: s.orders.pointsValueMinor,
      shippingDiscountMinor: s.orders.shippingDiscountMinor,
      totalMinor: s.orders.totalMinor,
      email: s.orders.email,
      paidAt: s.orders.paidAt,
      createdAt: s.orders.createdAt,
    })
    .from(s.couponRedemptions)
    .innerJoin(s.orders, eq(s.orders.id, s.couponRedemptions.orderId))
    .where(eq(s.couponRedemptions.couponId, id))
    .orderBy(desc(s.orders.createdAt))
    .limit(50);
  return { coupon, uses };
}

/** Status words for a code as it stands now. */
export function couponState(
  coupon: Pick<
    typeof s.coupons.$inferSelect,
    "isActive" | "startsAt" | "endsAt" | "maxRedemptions" | "redeemedCount"
  >,
  now = new Date(),
): "off" | "scheduled" | "ended" | "usedUp" | "on" {
  if (!coupon.isActive) return "off";
  if (coupon.endsAt && coupon.endsAt <= now) return "ended";
  if (coupon.startsAt && coupon.startsAt > now) return "scheduled";
  if (
    coupon.maxRedemptions !== null &&
    coupon.redeemedCount >= coupon.maxRedemptions
  )
    return "usedUp";
  return "on";
}

/** What staff can point a code or a sale at. */
export async function rewardScopes(db: Database) {
  const [categories, products, markets] = await Promise.all([
    db
      .select({
        id: s.categories.id,
        name: s.categoryTranslations.name,
        parentId: s.categories.parentId,
      })
      .from(s.categories)
      .innerJoin(
        s.categoryTranslations,
        and(
          eq(s.categoryTranslations.categoryId, s.categories.id),
          eq(s.categoryTranslations.locale, "en"),
        ),
      )
      .orderBy(asc(s.categories.sort), asc(s.categoryTranslations.name)),
    db
      .select({
        id: s.products.id,
        sku: s.products.sku,
        title: s.productTranslations.title,
        status: s.products.status,
      })
      .from(s.products)
      .innerJoin(
        s.productTranslations,
        and(
          eq(s.productTranslations.productId, s.products.id),
          eq(s.productTranslations.locale, "en"),
        ),
      )
      .where(ne(s.products.status, "archived"))
      .orderBy(asc(s.productTranslations.title))
      .limit(2000),
    db
      .select({ code: s.markets.code, name: s.markets.name })
      .from(s.markets)
      .orderBy(asc(s.markets.sort)),
  ]);
  // Each category followed by its own sub-categories (at any depth), so a dash means "inside it".
  const known = new Set(categories.map((c) => c.id));
  const under = (parentId: string | null): typeof categories =>
    categories
      .filter((c) =>
        parentId === null
          ? !c.parentId || !known.has(c.parentId)
          : c.parentId === parentId,
      )
      .flatMap((c) => [c, ...under(c.id)]);
  const tree = under(null);
  return { categories: tree, products, markets };
}

// ---------------------------------------------------------------- flash sales

/** What a flash sale wrote on each price, so it can be taken off again exactly. */
type Touched = {
  variantId: string;
  currencyCode: string;
  salePriceMinor: number;
};

export type FlashSaleRules = {
  percentBps: number;
  categoryIds: string[];
  productIds: string[];
  touched: Touched[];
  skipped: number;
  endedAt?: string;
};

export type FlashSaleDraft = {
  title: string;
  percentBps: number | null;
  categoryIds: string[];
  productIds: string[];
  startsAt: Date | null;
  endsAt: Date | null;
};

/** The sale price for a percentage off, rounded down to a whole unit of the currency (no odd cents). */
export function salePrice(
  priceMinor: number,
  percentBps: number,
  currency: string,
): number | null {
  const factor = 10 ** (isCurrencyCode(currency) ? minorUnits[currency] : 2);
  const raw = Math.floor((priceMinor * (10000 - percentBps)) / 10000);
  const whole = Math.floor(raw / factor) * factor;
  const sale = whole > 0 ? whole : raw;
  return sale > 0 && sale < priceMinor ? sale : null;
}

/**
 * Puts the chosen pieces on sale for the window: every price of every variant, in every currency.
 * A price that already has a sale of its own (now or planned) is left alone and counted as skipped.
 */
export async function startFlashSale(
  db: Database,
  input: FlashSaleDraft,
  actorUserId: string,
  now = new Date(),
): Promise<{ id: string; prices: number; skipped: number }> {
  const title = input.title.trim();
  if (!title || title.length > 80)
    throw new RewardsRefused(
      "Give the sale a name, up to 80 characters.",
      "title",
    );
  if (input.percentBps === null || input.percentBps >= 10000)
    throw new RewardsRefused(
      "Fill in the percentage off: a number from 0.01 to 99.99.",
      "percent",
    );
  const startsAt = input.startsAt ?? now;
  if (!input.endsAt)
    throw new RewardsRefused("A flash sale needs an end.", "endsAt");
  if (input.endsAt <= startsAt || input.endsAt <= now)
    throw new RewardsRefused(
      "The end must come after the start, and in the future.",
      "endsAt",
    );
  if (input.categoryIds.length === 0 && input.productIds.length === 0)
    throw new RewardsRefused(
      "Choose at least one category or piece.",
      "categoryIds",
    );
  const percentBps = input.percentBps;
  return db.transaction(async (tx) => {
    const variants = await tx
      .selectDistinct({ id: s.productVariants.id })
      .from(s.productVariants)
      .leftJoin(
        s.productCategories,
        eq(s.productCategories.productId, s.productVariants.productId),
      )
      .where(
        or(
          input.productIds.length > 0
            ? inArray(s.productVariants.productId, input.productIds)
            : undefined,
          input.categoryIds.length > 0
            ? inArray(s.productCategories.categoryId, input.categoryIds)
            : undefined,
        ),
      );
    const prices =
      variants.length === 0
        ? []
        : await tx
            .select()
            .from(s.variantPrices)
            .where(
              inArray(
                s.variantPrices.variantId,
                variants.map((v) => v.id),
              ),
            )
            .for("update");
    const touched: Touched[] = [];
    let skipped = 0;
    for (const price of prices) {
      const ownSale =
        price.salePriceMinor !== null &&
        (price.saleEndsAt === null || price.saleEndsAt > now);
      const sale = salePrice(price.priceMinor, percentBps, price.currencyCode);
      if (ownSale || sale === null) {
        skipped++;
        continue;
      }
      await tx
        .update(s.variantPrices)
        .set({
          salePriceMinor: sale,
          saleStartsAt: startsAt,
          saleEndsAt: input.endsAt,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(s.variantPrices.variantId, price.variantId),
            eq(s.variantPrices.currencyCode, price.currencyCode),
          ),
        );
      touched.push({
        variantId: price.variantId,
        currencyCode: price.currencyCode,
        salePriceMinor: sale,
      });
    }
    if (touched.length === 0)
      throw new RewardsRefused(
        skipped > 0
          ? "Every chosen piece already has a sale price of its own. Nothing was changed."
          : "The chosen categories and pieces have no prices yet. Nothing was changed.",
      );
    const rules: FlashSaleRules = {
      percentBps,
      categoryIds: input.categoryIds,
      productIds: input.productIds,
      touched,
      skipped,
    };
    const [row] = await tx
      .insert(s.promotions)
      .values({
        kind: "flash_sale",
        title: { en: title },
        rules,
        startsAt,
        endsAt: input.endsAt,
        isActive: true,
      })
      .returning({ id: s.promotions.id });
    await auditStaff(tx, {
      action: "flash_sale.started",
      actorUserId,
      entityType: "promotion",
      entityId: row!.id,
      after: { title, percentBps, prices: touched.length, skipped },
    });
    return { id: row!.id, prices: touched.length, skipped };
  });
}

/**
 * Ends a flash sale now: its sale prices come off. A price staff changed by hand since then is left
 * as they set it.
 */
export async function endFlashSale(
  db: Database,
  id: string,
  actorUserId: string,
  now = new Date(),
): Promise<number> {
  return db.transaction(async (tx) => {
    const [sale] = await tx
      .select()
      .from(s.promotions)
      .where(and(eq(s.promotions.id, id), eq(s.promotions.kind, "flash_sale")))
      .for("update");
    if (!sale) throw new RewardsRefused("This sale no longer exists.");
    if (!sale.isActive)
      throw new RewardsRefused("This sale has already ended.");
    const rules = sale.rules as FlashSaleRules;
    let cleared = 0;
    for (const price of rules.touched) {
      const done = await tx
        .update(s.variantPrices)
        .set({
          salePriceMinor: null,
          saleStartsAt: null,
          saleEndsAt: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(s.variantPrices.variantId, price.variantId),
            eq(s.variantPrices.currencyCode, price.currencyCode),
            eq(s.variantPrices.salePriceMinor, price.salePriceMinor),
          ),
        )
        .returning({ id: s.variantPrices.variantId });
      cleared += done.length;
    }
    await tx
      .update(s.promotions)
      .set({
        isActive: false,
        // The window stays valid when a sale is ended before it began.
        ...(now > sale.startsAt && (!sale.endsAt || sale.endsAt > now)
          ? { endsAt: now }
          : {}),
        rules: { ...rules, endedAt: now.toISOString() },
        updatedAt: new Date(),
      })
      .where(eq(s.promotions.id, id));
    await auditStaff(tx, {
      action: "flash_sale.ended",
      actorUserId,
      entityType: "promotion",
      entityId: id,
      after: { cleared },
    });
    return cleared;
  });
}

export async function listFlashSales(db: Database) {
  const rows = await db
    .select()
    .from(s.promotions)
    .where(eq(s.promotions.kind, "flash_sale"))
    .orderBy(desc(s.promotions.startsAt))
    .limit(100);
  return rows.map((row) => ({
    ...row,
    rules: row.rules as FlashSaleRules,
  }));
}

/** Words for a sale as it stands now. */
export function flashSaleState(
  sale: { isActive: boolean; startsAt: Date; endsAt: Date | null },
  now = new Date(),
): "ended" | "scheduled" | "on" {
  if (!sale.isActive || (sale.endsAt && sale.endsAt <= now)) return "ended";
  if (sale.startsAt > now) return "scheduled";
  return "on";
}

// ---------------------------------------------------------------- points and referrals

export async function saveLoyalty(
  db: Database,
  input: LoyaltySettings,
  actorUserId: string,
): Promise<void> {
  const parsed = loyaltySchema.safeParse(input);
  if (!parsed.success)
    throw new RewardsRefused(
      "Some numbers are out of range. Check each field and save again.",
    );
  const before = await loyaltySettings(db);
  const now = new Date().toISOString();
  const value: LoyaltySettings = {
    ...parsed.data,
    // Switching on starts the clock: orders paid before it earn nothing, even from the safety-net job.
    enabledAt: parsed.data.enabled
      ? before.enabled
        ? (before.enabledAt ?? now)
        : now
      : null,
    referralsEnabledAt: parsed.data.referralsEnabled
      ? before.referralsEnabled
        ? (before.referralsEnabledAt ?? now)
        : now
      : null,
  };
  await writeSetting(db, LOYALTY_KEY, value, actorUserId);
  await auditStaff(db, {
    action: "loyalty.settings_changed",
    actorUserId,
    entityType: "setting",
    entityId: LOYALTY_KEY,
    before: { ...before },
    after: { ...value },
  });
}

/** Adds or takes away points by hand, with the reason the customer will see in their history. */
export async function adjustPoints(
  db: Database,
  input: { userId: string; points: number; note: string },
  actorUserId: string,
): Promise<number> {
  const note = input.note.trim();
  if (!Number.isInteger(input.points) || input.points === 0)
    throw new RewardsRefused(
      "Give a whole number of points: 50 to add, -50 to take away.",
      "points",
    );
  if (Math.abs(input.points) > 1_000_000)
    throw new RewardsRefused(
      "That is more points than one change allows.",
      "points",
    );
  if (!note || note.length > 200)
    throw new RewardsRefused(
      "Say why, in up to 200 characters (kept with the change).",
      "note",
    );
  const [user] = await db
    .select({ id: s.users.id, status: s.users.status })
    .from(s.users)
    .where(eq(s.users.id, input.userId));
  if (!user) throw new RewardsRefused("This customer no longer exists.");
  if (user.status === "deleted" || user.status === "deletion_requested")
    throw new RewardsRefused(
      "This customer asked to be deleted, so their points are closed.",
    );
  const applied = await addPoints(db, {
    userId: input.userId,
    points: input.points,
    reason: "staff_adjustment",
    note,
    staffId: actorUserId,
  });
  await auditStaff(db, {
    action: "loyalty.points_adjusted",
    actorUserId,
    entityType: "user",
    entityId: input.userId,
    after: { asked: input.points, applied, note },
  });
  return applied;
}

/** The programme in numbers, for the panel. */
export async function loyaltyTotals(db: Database) {
  const [row] = await db
    .select({
      members: sql<number>`count(*) filter (where ${s.customerProfiles.loyaltyPoints} > 0)::int`,
      outstanding: sql<number>`coalesce(sum(${s.customerProfiles.loyaltyPoints}), 0)::int`,
      referred: sql<number>`count(*) filter (where ${s.customerProfiles.referredByUserId} is not null)::int`,
    })
    .from(s.customerProfiles);
  return row ?? { members: 0, outstanding: 0, referred: 0 };
}
