import { and, eq, inArray, ne, or, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { exchangeRateFor } from "@/lib/catalog/rates";
import {
  baseCurrency,
  minorUnits,
  type CurrencyCode,
} from "@/lib/money/currencies";
import { loyaltySettings, pointsValueBase } from "./loyalty-settings";

/*
 * What comes off a bag: a coupon code and loyalty points. Both are spread over the pieces, so tax
 * is worked out on what is really paid for each piece, and invoices and refunds see the same
 * amounts. A free-delivery coupon takes the delivery price off instead.
 */

export type CouponProblem =
  | "unknown"
  | "notYet"
  | "ended"
  | "usedUp"
  | "usedByYou"
  | "minimum"
  | "market"
  | "nothingEligible";

export type CouponRow = typeof s.coupons.$inferSelect;

/** Spreads `total` over lines in proportion to their amounts; no line gets more than its amount. */
export function spread(total: number, amounts: number[]): number[] {
  const sum = amounts.reduce((a, b) => a + b, 0);
  if (total <= 0 || sum <= 0) return amounts.map(() => 0);
  const capped = Math.min(total, sum);
  const exact = amounts.map((amount) => (capped * amount) / sum);
  const shares = exact.map(Math.floor);
  let left = capped - shares.reduce((a, b) => a + b, 0);
  // The cents left over go to the lines that lost most to rounding, largest first.
  const order = exact
    .map((value, index) => ({ index, rest: value - Math.floor(value) }))
    .sort((a, b) => b.rest - a.rest || amounts[b.index]! - amounts[a.index]!);
  for (const { index } of order) {
    if (left <= 0) break;
    if (shares[index]! < amounts[index]!) {
      shares[index]! += 1;
      left -= 1;
    }
  }
  return shares;
}

/** Converts between currencies through the base currency, rounding down (never in the shopper's disfavour). */
export async function convertDown(
  db: Database,
  amountMinor: number,
  from: CurrencyCode,
  to: CurrencyCode,
): Promise<number | null> {
  if (from === to) return amountMinor;
  const toBase = async (amount: number, currency: CurrencyCode) => {
    if (currency === baseCurrency) return amount;
    const rate = await exchangeRateFor(db, currency);
    if (!rate) return null;
    return (
      (amount / 10 ** minorUnits[currency] / rate.rate) *
      10 ** minorUnits[baseCurrency]
    );
  };
  const inBase = await toBase(amountMinor, from);
  if (inBase === null) return null;
  if (to === baseCurrency) return Math.floor(inBase + 1e-9);
  const rate = await exchangeRateFor(db, to);
  if (!rate) return null;
  return Math.floor(
    (inBase / 10 ** minorUnits[baseCurrency]) *
      rate.rate *
      10 ** minorUnits[to] +
      1e-9,
  );
}

export const normalizeCode = (code: string) =>
  code.trim().toUpperCase().replace(/\s+/g, "");

export async function findCoupon(
  db: Database,
  code: string,
): Promise<CouponRow | null> {
  const clean = normalizeCode(code);
  if (!/^[A-Z0-9_-]{3,32}$/.test(clean)) return null;
  const [row] = await db
    .select()
    .from(s.coupons)
    .where(eq(s.coupons.code, clean));
  return row ?? null;
}

export type DiscountLine = {
  variantId: string;
  amountMinor: number;
  onSale: boolean;
};

export type DiscountInput = {
  cartId: string;
  currency: CurrencyCode;
  marketCode: string | null;
  lines: DiscountLine[];
  couponCode: string | null;
  pointsToUse: number;
  userId: string | null;
  email: string | null;
  /** The chosen delivery's price, once chosen. */
  shippingMinor: number | null;
  now?: Date;
};

export type BagDiscount = {
  coupon: {
    id: string;
    code: string;
    kind: CouponRow["kind"];
    /** Off the pieces (0 for free delivery). */
    discountMinor: number;
  } | null;
  couponProblem: CouponProblem | null;
  /** For the "spend at least" message. */
  minimumMinor: number | null;
  points: { used: number; valueMinor: number; balance: number };
  /** Coupon and points together, per variant. */
  lineDiscounts: Record<string, number>;
  /** Off the pieces in all. */
  discountMinor: number;
  freeShipping: boolean;
  /** The delivery price the coupon took off. */
  shippingDiscountMinor: number;
};

async function eligibleVariants(
  db: Database,
  coupon: CouponRow,
  lines: DiscountLine[],
): Promise<Set<string>> {
  const rules = coupon.appliesTo ?? {};
  let pool = lines.filter((line) => !(rules.excludeSaleItems && line.onSale));
  const products = rules.productIds ?? [];
  const categories = rules.categoryIds ?? [];
  if (pool.length > 0 && (products.length > 0 || categories.length > 0)) {
    const rows = await db
      .select({
        variantId: s.productVariants.id,
        productId: s.productVariants.productId,
        categoryId: s.productCategories.categoryId,
      })
      .from(s.productVariants)
      .leftJoin(
        s.productCategories,
        eq(s.productCategories.productId, s.productVariants.productId),
      )
      .where(
        inArray(
          s.productVariants.id,
          pool.map((line) => line.variantId),
        ),
      );
    const ok = new Set(
      rows
        .filter(
          (row) =>
            products.includes(row.productId) ||
            (row.categoryId !== null && categories.includes(row.categoryId)),
        )
        .map((row) => row.variantId),
    );
    pool = pool.filter((line) => ok.has(line.variantId));
  }
  return new Set(pool.map((line) => line.variantId));
}

/** How many times this customer already used the coupon, leaving out this bag's own unpaid order. */
async function usesBy(
  db: Database,
  coupon: CouponRow,
  input: Pick<DiscountInput, "userId" | "email" | "cartId">,
): Promise<number> {
  const who = [
    input.userId ? eq(s.couponRedemptions.userId, input.userId) : undefined,
    input.email ? eq(s.couponRedemptions.email, input.email) : undefined,
  ].filter(Boolean);
  if (who.length === 0) return 0;
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.couponRedemptions)
    .innerJoin(s.orders, eq(s.orders.id, s.couponRedemptions.orderId))
    .where(
      and(
        eq(s.couponRedemptions.couponId, coupon.id),
        or(...who),
        ne(s.orders.status, "cancelled"),
        sql`${s.orders.cartId} IS DISTINCT FROM ${input.cartId}`,
      ),
    );
  return row?.n ?? 0;
}

/** Whether this bag's own unpaid order already holds one of the coupon's uses. */
async function heldByThisBag(db: Database, coupon: CouponRow, cartId: string) {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.couponRedemptions)
    .innerJoin(s.orders, eq(s.orders.id, s.couponRedemptions.orderId))
    .where(
      and(
        eq(s.couponRedemptions.couponId, coupon.id),
        eq(s.orders.cartId, cartId),
        eq(s.orders.status, "pending_payment"),
      ),
    );
  return (row?.n ?? 0) > 0;
}

/** Checks a coupon against a bag and works out what it takes off the pieces. */
export async function checkCoupon(
  db: Database,
  coupon: CouponRow | null,
  input: DiscountInput,
): Promise<
  | { ok: true; discountMinor: number; eligible: Set<string> }
  | { ok: false; problem: CouponProblem; minimumMinor?: number }
> {
  const now = input.now ?? new Date();
  if (!coupon || !coupon.isActive) return { ok: false, problem: "unknown" };
  if (coupon.startsAt && coupon.startsAt > now)
    return { ok: false, problem: "notYet" };
  if (coupon.endsAt && coupon.endsAt <= now)
    return { ok: false, problem: "ended" };
  if (
    coupon.marketCodes &&
    coupon.marketCodes.length > 0 &&
    !(input.marketCode && coupon.marketCodes.includes(input.marketCode))
  )
    return { ok: false, problem: "market" };
  if (
    coupon.maxRedemptions !== null &&
    coupon.redeemedCount >= coupon.maxRedemptions &&
    !(await heldByThisBag(db, coupon, input.cartId))
  )
    return { ok: false, problem: "usedUp" };
  if ((await usesBy(db, coupon, input)) >= coupon.maxPerCustomer)
    return { ok: false, problem: "usedByYou" };
  const eligible = await eligibleVariants(db, coupon, input.lines);
  const eligibleMinor = input.lines
    .filter((line) => eligible.has(line.variantId))
    .reduce((sum, line) => sum + line.amountMinor, 0);
  if (eligibleMinor <= 0 && coupon.kind !== "free_shipping")
    return { ok: false, problem: "nothingEligible" };
  if (coupon.minSubtotalMinor) {
    const minimum = await convertDown(
      db,
      coupon.minSubtotalMinor,
      (coupon.currencyCode ?? baseCurrency) as CurrencyCode,
      input.currency,
    );
    const subtotal = input.lines.reduce((sum, l) => sum + l.amountMinor, 0);
    if (minimum === null || subtotal < minimum)
      return {
        ok: false,
        problem: "minimum",
        minimumMinor: minimum ?? undefined,
      };
  }
  let discountMinor = 0;
  if (coupon.kind === "percent")
    discountMinor = Math.floor((eligibleMinor * coupon.percentBps!) / 10000);
  else if (coupon.kind === "fixed") {
    const amount = await convertDown(
      db,
      coupon.amountMinor!,
      coupon.currencyCode as CurrencyCode,
      input.currency,
    );
    if (amount === null) return { ok: false, problem: "unknown" };
    discountMinor = Math.min(amount, eligibleMinor);
  }
  return { ok: true, discountMinor, eligible };
}

/** Everything that comes off this bag: the coupon (if it still holds) and the points chosen. */
export async function discountsFor(
  db: Database,
  input: DiscountInput,
): Promise<BagDiscount> {
  const lineDiscounts: Record<string, number> = Object.fromEntries(
    input.lines.map((line) => [line.variantId, 0]),
  );
  const result: BagDiscount = {
    coupon: null,
    couponProblem: null,
    minimumMinor: null,
    points: { used: 0, valueMinor: 0, balance: 0 },
    lineDiscounts,
    discountMinor: 0,
    freeShipping: false,
    shippingDiscountMinor: 0,
  };
  if (input.couponCode) {
    const coupon = await findCoupon(db, input.couponCode);
    const checked = await checkCoupon(db, coupon, input);
    if (!checked.ok) {
      result.couponProblem = checked.problem;
      result.minimumMinor = checked.minimumMinor ?? null;
    } else {
      const eligible = input.lines.filter((line) =>
        checked.eligible.has(line.variantId),
      );
      const shares = spread(
        checked.discountMinor,
        eligible.map((line) => line.amountMinor),
      );
      eligible.forEach((line, i) => {
        lineDiscounts[line.variantId]! += shares[i]!;
      });
      result.coupon = {
        id: coupon!.id,
        code: coupon!.code,
        kind: coupon!.kind,
        discountMinor: checked.discountMinor,
      };
      if (coupon!.kind === "free_shipping") {
        result.freeShipping = true;
        result.shippingDiscountMinor = input.shippingMinor ?? 0;
      }
    }
  }
  // Points, for a signed-in customer, after the coupon, up to the program's share of the pieces.
  if (input.userId) {
    const [profile] = await db
      .select({ points: s.customerProfiles.loyaltyPoints })
      .from(s.customerProfiles)
      .where(eq(s.customerProfiles.userId, input.userId));
    result.points.balance = profile?.points ?? 0;
    const settings = await loyaltySettings(db);
    const wanted = Math.min(input.pointsToUse, result.points.balance);
    if (settings.enabled && wanted >= settings.minRedeem && wanted > 0) {
      const afterCoupon = input.lines.map(
        (line) => line.amountMinor - lineDiscounts[line.variantId]!,
      );
      const left = afterCoupon.reduce((a, b) => a + b, 0);
      const cap = Math.floor((left * settings.maxSharePercent) / 100);
      // The most points the cap allows, in whole points.
      const capBase = await convertDown(db, cap, input.currency, baseCurrency);
      const perPoint = settings.valuePer100Minor / 100;
      const allowed =
        capBase === null || perPoint <= 0
          ? 0
          : Math.min(wanted, Math.floor(capBase / perPoint + 1e-9));
      if (allowed >= settings.minRedeem && allowed > 0) {
        const value = await convertDown(
          db,
          pointsValueBase(allowed, settings),
          baseCurrency,
          input.currency,
        );
        const valueMinor = Math.min(value ?? 0, cap);
        if (valueMinor > 0) {
          const shares = spread(valueMinor, afterCoupon);
          input.lines.forEach((line, i) => {
            lineDiscounts[line.variantId]! += shares[i]!;
          });
          result.points.used = allowed;
          result.points.valueMinor = valueMinor;
        }
      }
    }
  }
  result.discountMinor = Object.values(lineDiscounts).reduce(
    (a, b) => a + b,
    0,
  );
  return result;
}
