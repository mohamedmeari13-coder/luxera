import { and, desc, eq, gte, isNotNull, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { baseCurrency } from "@/lib/money/currencies";

/*
 * The overview's figures. A sale is an order whose payment the provider confirmed (paid_at is set),
 * counted on the day it was paid. Money is kept per currency; totals across currencies use the
 * base-currency amount fixed when the order was placed, and orders placed without an exchange rate
 * are counted separately rather than guessed.
 */

export const periods = {
  "7d": { days: 7, label: "Last 7 days" },
  "30d": { days: 30, label: "Last 30 days" },
  "90d": { days: 90, label: "Last 90 days" },
  "365d": { days: 365, label: "Last 12 months" },
} as const;
export type PeriodKey = keyof typeof periods;

export const isPeriod = (value: unknown): value is PeriodKey =>
  typeof value === "string" && value in periods;

export type CurrencyFigures = {
  currency: string;
  orders: number;
  grossMinor: number;
  refundedMinor: number;
};

export type Overview = {
  since: Date;
  baseCurrency: string;
  orders: number;
  /** Paid orders' totals in the base currency (those with an exchange rate). */
  grossBaseMinor: number;
  refundedBaseMinor: number;
  /** Paid orders whose currency had no exchange rate when placed. */
  ordersWithoutRate: number;
  byCurrency: CurrencyFigures[];
  buyers: number;
  newAccounts: number;
  bestSellers: Array<{
    productId: string | null;
    title: string;
    units: number;
    orders: number;
  }>;
  byCountry: Array<{ country: string; orders: number; baseMinor: number }>;
  byCategory: Array<{ category: string; units: number; baseMinor: number }>;
  lowStock: Array<{
    productId: string;
    title: string;
    sku: string;
    available: number;
    threshold: number;
  }>;
  lowStockCount: number;
  waiting: { toShip: number; unpaidOpen: number; manualRefunds: number };
};

export async function overview(
  db: Database,
  period: PeriodKey,
  now = new Date(),
): Promise<Overview> {
  const since = new Date(now.getTime() - periods[period].days * 86_400_000);
  const paidInPeriod = and(
    isNotNull(s.orders.paidAt),
    gte(s.orders.paidAt, since),
  );

  const [totals] = await db
    .select({
      orders: sql<number>`count(*)::int`,
      grossBase: sql<number>`coalesce(sum(${s.orders.baseTotalMinor}), 0)::bigint`,
      withoutRate: sql<number>`count(*) FILTER (WHERE ${s.orders.baseTotalMinor} IS NULL)::int`,
      buyers: sql<number>`count(DISTINCT lower(${s.orders.email}))::int`,
    })
    .from(s.orders)
    .where(paidInPeriod);

  const byCurrencyRows = await db
    .select({
      currency: s.orders.currencyCode,
      orders: sql<number>`count(*)::int`,
      gross: sql<number>`sum(${s.orders.totalMinor})::bigint`,
    })
    .from(s.orders)
    .where(paidInPeriod)
    .groupBy(s.orders.currencyCode);

  // Refunds are counted when the provider confirmed them, whenever the order was paid.
  const refundRows = await db
    .select({
      currency: s.refunds.currencyCode,
      amount: sql<number>`sum(${s.refunds.amountMinor})::bigint`,
      base: sql<number>`coalesce(sum(round(${s.refunds.amountMinor} / nullif(${s.orders.exchangeRate}, 0))), 0)::bigint`,
    })
    .from(s.refunds)
    .innerJoin(s.orders, eq(s.orders.id, s.refunds.orderId))
    .where(
      and(eq(s.refunds.status, "succeeded"), gte(s.refunds.completedAt, since)),
    )
    .groupBy(s.refunds.currencyCode);

  const currencies = new Set([
    ...byCurrencyRows.map((row) => row.currency),
    ...refundRows.map((row) => row.currency),
  ]);
  const byCurrency = [...currencies].sort().map((currency) => {
    const sale = byCurrencyRows.find((row) => row.currency === currency);
    const refund = refundRows.find((row) => row.currency === currency);
    return {
      currency,
      orders: sale?.orders ?? 0,
      grossMinor: Number(sale?.gross ?? 0),
      refundedMinor: Number(refund?.amount ?? 0),
    };
  });

  const [accounts] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.users)
    .where(
      and(
        gte(s.users.createdAt, since),
        sql`NOT EXISTS (SELECT 1 FROM ${s.adminUsers} WHERE ${s.adminUsers.userId} = "users"."id")`,
      ),
    );

  const bestSellers = await db
    .select({
      productId: s.orderItems.productId,
      title: sql<string>`max(${s.orderItems.title})`,
      units: sql<number>`sum(${s.orderItems.quantity})::int`,
      orders: sql<number>`count(DISTINCT ${s.orderItems.orderId})::int`,
    })
    .from(s.orderItems)
    .innerJoin(s.orders, eq(s.orders.id, s.orderItems.orderId))
    .where(paidInPeriod)
    .groupBy(s.orderItems.productId)
    .orderBy(desc(sql`sum(${s.orderItems.quantity})`))
    .limit(5);

  const byCountry = await db
    .select({
      country: sql<string>`coalesce(${s.orders.shippingAddress}->>'countryCode', '—')`,
      orders: sql<number>`count(*)::int`,
      baseMinor: sql<number>`coalesce(sum(${s.orders.baseTotalMinor}), 0)::bigint`,
    })
    .from(s.orders)
    .where(paidInPeriod)
    .groupBy(sql`1`)
    .orderBy(desc(sql`count(*)`))
    .limit(8);

  const byCategory = await db
    .select({
      category: sql<string>`coalesce(${s.categoryTranslations.name}, 'No category')`,
      units: sql<number>`sum(${s.orderItems.quantity})::int`,
      baseMinor: sql<number>`coalesce(sum(round(${s.orderItems.totalMinor} / nullif(${s.orders.exchangeRate}, 0))), 0)::bigint`,
    })
    .from(s.orderItems)
    .innerJoin(s.orders, eq(s.orders.id, s.orderItems.orderId))
    .leftJoin(
      s.productCategories,
      and(
        eq(s.productCategories.productId, s.orderItems.productId),
        eq(s.productCategories.isPrimary, true),
      ),
    )
    .leftJoin(
      s.categoryTranslations,
      and(
        eq(s.categoryTranslations.categoryId, s.productCategories.categoryId),
        eq(s.categoryTranslations.locale, "en"),
      ),
    )
    .where(paidInPeriod)
    .groupBy(sql`1`)
    .orderBy(desc(sql`sum(${s.orderItems.quantity})`))
    .limit(8);

  const lowStock = await lowStockVariants(db, 1000);

  const [waiting] = await db
    .select({
      toShip: sql<number>`count(*) FILTER (WHERE ${s.orders.status} IN ('paid', 'processing', 'ready_to_ship'))::int`,
      unpaidOpen: sql<number>`count(*) FILTER (WHERE ${s.orders.status} = 'pending_payment')::int`,
    })
    .from(s.orders);
  const [manual] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.refunds)
    .where(eq(s.refunds.status, "requested"));

  return {
    since,
    baseCurrency,
    orders: totals?.orders ?? 0,
    grossBaseMinor: Number(totals?.grossBase ?? 0),
    refundedBaseMinor: refundRows.reduce(
      (sum, row) => sum + Number(row.base),
      0,
    ),
    ordersWithoutRate: totals?.withoutRate ?? 0,
    byCurrency,
    buyers: totals?.buyers ?? 0,
    newAccounts: accounts?.n ?? 0,
    bestSellers,
    byCountry: byCountry.map((row) => ({
      ...row,
      baseMinor: Number(row.baseMinor),
    })),
    byCategory: byCategory.map((row) => ({
      ...row,
      baseMinor: Number(row.baseMinor),
    })),
    lowStock: lowStock.slice(0, 8),
    lowStockCount: lowStock.length,
    waiting: {
      toShip: waiting?.toShip ?? 0,
      unpaidOpen: waiting?.unpaidOpen ?? 0,
      manualRefunds: manual?.n ?? 0,
    },
  };
}

/**
 * Active products' variants at or below their product's low-stock level: pieces on hand that are
 * not held for unpaid orders, across all locations.
 */
export async function lowStockVariants(db: Database, limit = 50) {
  const available = sql<number>`coalesce(sum(${s.inventory.onHand} - ${s.inventory.reserved}), 0)::int`;
  const rows = await db
    .select({
      productId: s.products.id,
      title: sql<string>`coalesce(max(${s.productTranslations.title}), max(${s.products.sku}))`,
      sku: s.productVariants.sku,
      available,
      threshold: s.products.lowStockThreshold,
    })
    .from(s.productVariants)
    .innerJoin(s.products, eq(s.products.id, s.productVariants.productId))
    .leftJoin(s.inventory, eq(s.inventory.variantId, s.productVariants.id))
    .leftJoin(
      s.productTranslations,
      and(
        eq(s.productTranslations.productId, s.products.id),
        eq(s.productTranslations.locale, "en"),
      ),
    )
    .where(
      and(
        eq(s.products.status, "active"),
        eq(s.productVariants.isActive, true),
      ),
    )
    .groupBy(
      s.products.id,
      s.productVariants.id,
      s.productVariants.sku,
      s.products.lowStockThreshold,
    )
    .having(sql`${available} <= ${s.products.lowStockThreshold}`)
    .orderBy(sql`${available}`, s.productVariants.sku)
    .limit(limit);
  return rows;
}
