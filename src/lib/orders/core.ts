import { randomInt } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import type { AddressSnapshot } from "@/db/schema/commerce";
import type { Locale } from "@/i18n/config";
import type { BagView } from "@/lib/bag/core";
import { exchangeRateFor } from "@/lib/catalog/rates";
import type { DeliveryOption } from "@/lib/checkout/core";
import type { BagDiscount } from "@/lib/marketing/discounts";
import { holdRewards, releaseRewards } from "@/lib/marketing/loyalty";
import { baseCurrency, type CurrencyCode } from "@/lib/money/currencies";
import { newToken, sha256 } from "@/lib/security/tokens";
import type { TaxOutcome } from "@/lib/tax/engine";

/*
 * Orders. An order is written when the customer presses Pay: its lines, prices, address and
 * delivery are copied from the bag (later changes to products or the address book do not touch it),
 * and its pieces are held (inventory.reserved) while the customer is on the payment page. A
 * confirmed payment turns the hold into a sale; an order left unpaid expires and the hold is let go.
 */

/** How long pieces are held for a customer on the payment page. */
export const PAYMENT_WINDOW_MINUTES = 45;

const NUMBER_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/** "LX-7Q4K2M": random, so it says nothing about how many orders the store has. */
export function newOrderNumber(): string {
  let out = "";
  for (let i = 0; i < 6; i++)
    out += NUMBER_ALPHABET[randomInt(NUMBER_ALPHABET.length)];
  return `LX-${out}`;
}

export class OutOfStock extends Error {
  constructor(readonly variantId: string) {
    super("not enough stock");
    this.name = "OutOfStock";
  }
}

type OrderLine = {
  variantId: string;
  sku: string;
  title: string;
  options: string;
  imageKey: string | null;
  quantity: number;
  unitMinor: number;
};

/** Holds stock for an order, taking from the main location first. Throws OutOfStock. */
export async function reserveStock(
  db: Database,
  orderId: string,
  lines: Array<{ variantId: string; quantity: number }>,
): Promise<void> {
  for (const line of lines) {
    const rows = await db
      .select()
      .from(s.inventory)
      .where(eq(s.inventory.variantId, line.variantId))
      .orderBy(
        sql`${s.inventory.locationCode} <> 'main'`,
        asc(s.inventory.locationCode),
      )
      .for("update");
    let left = line.quantity;
    for (const row of rows) {
      const take = Math.min(left, row.onHand - row.reserved);
      if (take <= 0) continue;
      await db
        .update(s.inventory)
        .set({
          reserved: sql`${s.inventory.reserved} + ${take}`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(s.inventory.variantId, row.variantId),
            eq(s.inventory.locationCode, row.locationCode),
          ),
        );
      await db.insert(s.inventoryMovements).values({
        variantId: row.variantId,
        locationCode: row.locationCode,
        reservedDelta: take,
        reason: "reserve",
        referenceType: "order",
        referenceId: orderId,
      });
      left -= take;
      if (left === 0) break;
    }
    if (left > 0) throw new OutOfStock(line.variantId);
  }
}

/** What is still held for an order, per variant and location. */
async function heldStock(db: Database, orderId: string) {
  const rows = await db
    .select({
      variantId: s.inventoryMovements.variantId,
      locationCode: s.inventoryMovements.locationCode,
      held: sql<number>`sum(${s.inventoryMovements.reservedDelta})::int`,
    })
    .from(s.inventoryMovements)
    .where(
      and(
        eq(s.inventoryMovements.referenceType, "order"),
        eq(s.inventoryMovements.referenceId, orderId),
      ),
    )
    .groupBy(s.inventoryMovements.variantId, s.inventoryMovements.locationCode);
  return rows.filter((row) => row.held > 0);
}

/** Lets go of an unpaid order's hold. */
export async function releaseStock(
  db: Database,
  orderId: string,
): Promise<void> {
  for (const row of await heldStock(db, orderId)) {
    await db
      .update(s.inventory)
      .set({
        reserved: sql`greatest(${s.inventory.reserved} - ${row.held}, 0)`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(s.inventory.variantId, row.variantId),
          eq(s.inventory.locationCode, row.locationCode),
        ),
      );
    await db.insert(s.inventoryMovements).values({
      variantId: row.variantId,
      locationCode: row.locationCode,
      reservedDelta: -row.held,
      reason: "release",
      referenceType: "order",
      referenceId: orderId,
    });
  }
}

/** Turns a paid order's hold into a sale: the pieces leave stock. */
export async function sellStock(db: Database, orderId: string): Promise<void> {
  for (const row of await heldStock(db, orderId)) {
    await db
      .update(s.inventory)
      .set({
        onHand: sql`${s.inventory.onHand} - ${row.held}`,
        reserved: sql`${s.inventory.reserved} - ${row.held}`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(s.inventory.variantId, row.variantId),
          eq(s.inventory.locationCode, row.locationCode),
        ),
      );
    await db.insert(s.inventoryMovements).values({
      variantId: row.variantId,
      locationCode: row.locationCode,
      onHandDelta: -row.held,
      reservedDelta: -row.held,
      reason: "sale",
      referenceType: "order",
      referenceId: orderId,
    });
  }
}

export type PlaceOrderInput = {
  cartId: string;
  view: BagView;
  email: string;
  address: AddressSnapshot;
  method: DeliveryOption;
  userId: string | null;
  locale: Locale;
  /** The tax worked out for this bag, address and delivery (lib/tax). */
  tax: TaxOutcome;
  /** Who pays import duties, for a parcel that crosses a border; null within the store's country. */
  incoterm: "DAP" | "DDP" | null;
  /** Order updates to the delivery phone too, as the shopper asked. */
  updatesChannel?: "sms" | "whatsapp" | null;
  /** The coupon and points worked out for this bag (lib/marketing/discounts). */
  discount?: BagDiscount | null;
};

export type PlacedOrder = {
  orderId: string;
  number: string;
  accessToken: string;
  totalMinor: number;
  currency: CurrencyCode;
  /** Earlier unpaid orders from the same bag that this one replaced (their payments to stop). */
  replacedOrderIds: string[];
  reused: boolean;
};

function linesFromBag(view: BagView): OrderLine[] {
  return view.lines.map((line) => {
    if (line.status !== "ok" || !line.price)
      throw new OutOfStock(line.variantId);
    return {
      variantId: line.variantId,
      sku: line.sku,
      title: line.title,
      options: line.options,
      imageKey: line.image?.src ?? null,
      quantity: line.quantity,
      unitMinor: line.price.saleMinor ?? line.price.amountMinor,
    };
  });
}

/** The database keeps JSON keys in its own order, and leaves out empty ones: compare values. */
function sameAddress(a: AddressSnapshot | null, b: AddressSnapshot): boolean {
  if (!a) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<
    keyof AddressSnapshot
  >;
  return [...keys].every((key) => (a[key] ?? "") === (b[key] ?? ""));
}

const sameLines = (
  a: Array<{
    variantId: string | null;
    quantity: number;
    unitPriceMinor: number;
  }>,
  b: OrderLine[],
) =>
  a.length === b.length &&
  b.every((line) =>
    a.some(
      (item) =>
        item.variantId === line.variantId &&
        item.quantity === line.quantity &&
        item.unitPriceMinor === line.unitMinor,
    ),
  );

/**
 * Writes the order for the bag and holds its pieces, in one transaction. If the same bag already
 * has an unpaid order with exactly the same contents, address and delivery, that order is used
 * again (a new payment attempt); any other unpaid order from this bag is cancelled and its hold
 * let go, so one bag never holds stock twice.
 */
export async function placeOrder(
  db: Database,
  input: PlaceOrderInput,
): Promise<PlacedOrder> {
  const lines = linesFromBag(input.view);
  if (lines.length === 0) throw new OutOfStock("empty");
  const currency = input.view.currency;
  const subtotalMinor = lines.reduce(
    (sum, line) => sum + line.unitMinor * line.quantity,
    0,
  );
  if (
    subtotalMinor !== input.view.subtotalMinor ||
    input.method.currency !== currency
  )
    throw new Error("bag and delivery disagree");
  const discount = input.discount ?? null;
  const lineDiscount = (variantId: string) =>
    discount?.lineDiscounts[variantId] ?? 0;
  const discountMinor = lines.reduce(
    (sum, line) => sum + lineDiscount(line.variantId),
    0,
  );
  if (discountMinor > subtotalMinor) throw new Error("discount too large");
  const freeShipping = Boolean(discount?.freeShipping);
  const shippingMinor = freeShipping ? 0 : input.method.priceMinor;
  const shippingDiscountMinor = freeShipping ? input.method.priceMinor : 0;
  const couponCode = discount?.coupon?.code ?? null;
  const pointsUsed = discount?.points.used ?? 0;
  const pointsValueMinor = discount?.points.valueMinor ?? 0;
  const taxByVariant = new Map(input.tax.lines.map((line) => [line.key, line]));
  if (lines.some((line) => !taxByVariant.has(line.variantId)))
    throw new Error("tax and bag disagree");
  const totalMinor =
    subtotalMinor - discountMinor + shippingMinor + input.tax.addedMinor;
  const rate =
    currency === baseCurrency ? null : await exchangeRateFor(db, currency);
  const accessToken = newToken(24);

  return db.transaction(async (tx) => {
    const [cart] = await tx
      .select()
      .from(s.carts)
      .where(eq(s.carts.id, input.cartId))
      .for("update");
    if (!cart) throw new Error("bag not found");

    const pending = await tx
      .select()
      .from(s.orders)
      .where(
        and(
          eq(s.orders.cartId, input.cartId),
          eq(s.orders.status, "pending_payment"),
        ),
      );
    const replacedOrderIds: string[] = [];
    let reuse: (typeof pending)[number] | undefined;
    for (const order of pending) {
      const items = await tx
        .select()
        .from(s.orderItems)
        .where(eq(s.orderItems.orderId, order.id));
      const same =
        !reuse &&
        order.currencyCode === currency &&
        order.totalMinor === totalMinor &&
        order.discountMinor === discountMinor &&
        (order.couponCode ?? null) === couponCode &&
        order.pointsUsed === pointsUsed &&
        order.email === input.email &&
        order.shippingMethod?.methodId === input.method.id &&
        sameAddress(order.shippingAddress, input.address) &&
        sameLines(items, lines) &&
        order.paymentExpiresAt !== null &&
        order.paymentExpiresAt.getTime() > Date.now() + 5 * 60_000;
      if (same) {
        reuse = order;
        continue;
      }
      await tx
        .update(s.orders)
        .set({
          status: "cancelled",
          cancelledAt: new Date(),
          cancelReason: "replaced by a newer checkout",
          updatedAt: new Date(),
        })
        .where(eq(s.orders.id, order.id));
      await releaseStock(tx, order.id);
      await releaseRewards(tx, order.id);
      replacedOrderIds.push(order.id);
    }
    if (reuse) {
      await tx
        .update(s.orders)
        .set({
          accessTokenHash: sha256(accessToken),
          userId: input.userId ?? reuse.userId,
          locale: input.locale,
          paymentExpiresAt: sql`now() + make_interval(mins => ${PAYMENT_WINDOW_MINUTES})`,
          updatedAt: new Date(),
        })
        .where(eq(s.orders.id, reuse.id));
      return {
        orderId: reuse.id,
        number: reuse.number,
        accessToken,
        totalMinor,
        currency,
        replacedOrderIds,
        reused: true,
      };
    }

    const variants = await tx
      .select({
        id: s.productVariants.id,
        productId: s.productVariants.productId,
        weight: s.productVariants.weightGrams,
        productWeight: s.products.weightGrams,
        hsCode: s.products.hsCode,
        origin: s.products.countryOfOrigin,
      })
      .from(s.productVariants)
      .innerJoin(s.products, eq(s.products.id, s.productVariants.productId))
      .where(
        inArray(
          s.productVariants.id,
          lines.map((line) => line.variantId),
        ),
      );
    const byVariant = new Map(variants.map((v) => [v.id, v]));

    let order: typeof s.orders.$inferSelect | undefined;
    for (let attempt = 0; attempt < 5 && !order; attempt++) {
      const inserted = await tx
        .insert(s.orders)
        .values({
          number: newOrderNumber(),
          userId: input.userId,
          email: input.email,
          phone: input.address.phone ?? null,
          locale: input.locale,
          marketCode: cart.marketCode,
          currencyCode: currency,
          subtotalMinor,
          discountMinor,
          shippingMinor,
          shippingDiscountMinor,
          pointsUsed,
          pointsValueMinor,
          couponCode,
          totalMinor,
          taxMinor: input.tax.taxMinor,
          pricesIncludeTax: input.tax.pricesIncludeTax,
          taxBreakdown: input.tax.breakdown.map((part) => ({
            ruleId: part.ruleId,
            rateBps: part.rateBps,
            amountMinor: part.amountMinor,
            scheme: part.scheme,
            name: part.name,
            countryCode: part.countryCode,
          })),
          incoterm: input.incoterm,
          updatesChannel:
            input.updatesChannel && input.address.phone
              ? input.updatesChannel
              : null,
          baseCurrencyCode: baseCurrency,
          baseTotalMinor:
            currency === baseCurrency
              ? totalMinor
              : rate
                ? Math.round(totalMinor / rate.rate)
                : null,
          exchangeRate:
            currency === baseCurrency ? "1" : rate ? String(rate.rate) : null,
          shippingAddress: input.address,
          billingAddress: input.address,
          shippingMethod: {
            methodId: input.method.id,
            carrierCode: input.method.carrierCode,
            service: input.method.service,
            kind: input.method.kind,
            label: input.method.name,
            rateSource:
              input.method.source === "carrier" ? "carrier" : "manual",
            ...(input.method.source === "carrier"
              ? {
                  quoteId: input.method.quoteId ?? undefined,
                  serviceName: input.method.serviceName,
                  estimateFrom: input.method.estimateFrom,
                  estimateTo: input.method.estimateTo,
                }
              : {
                  minDays: input.method.minDays,
                  maxDays: input.method.maxDays,
                }),
          },
          cartId: input.cartId,
          accessTokenHash: sha256(accessToken),
          paymentExpiresAt: sql`now() + make_interval(mins => ${PAYMENT_WINDOW_MINUTES})`,
        })
        .onConflictDoNothing({ target: s.orders.number })
        .returning();
      order = inserted[0];
    }
    if (!order) throw new Error("could not number the order");

    await tx.insert(s.orderItems).values(
      lines.map((line) => {
        const variant = byVariant.get(line.variantId);
        return {
          orderId: order.id,
          productId: variant?.productId ?? null,
          variantId: line.variantId,
          sku: line.sku,
          title: line.title,
          variantTitle: line.options || null,
          imageKey: line.imageKey,
          unitPriceMinor: line.unitMinor,
          quantity: line.quantity,
          discountMinor: lineDiscount(line.variantId),
          totalMinor:
            line.unitMinor * line.quantity - lineDiscount(line.variantId),
          taxRateBps: taxByVariant.get(line.variantId)?.rateBps ?? 0,
          taxMinor: taxByVariant.get(line.variantId)?.taxMinor ?? 0,
          hsCode: variant?.hsCode ?? null,
          countryOfOrigin: variant?.origin ?? null,
          weightGrams: variant?.weight ?? variant?.productWeight ?? null,
        };
      }),
    );
    await reserveStock(tx, order.id, lines);
    await holdRewards(tx, {
      id: order.id,
      userId: input.userId,
      email: input.email,
      couponId: discount?.coupon?.id ?? null,
      pointsUsed,
    });
    return {
      orderId: order.id,
      number: order.number,
      accessToken,
      totalMinor,
      currency,
      replacedOrderIds,
      reused: false,
    };
  });
}

/** Takes what was bought out of the bag it came from; anything added since stays. */
export async function removeBoughtFromBag(
  db: Database,
  orderId: string,
): Promise<void> {
  const [order] = await db
    .select({ cartId: s.orders.cartId })
    .from(s.orders)
    .where(eq(s.orders.id, orderId));
  if (!order?.cartId) return;
  const items = await db
    .select({
      variantId: s.orderItems.variantId,
      quantity: s.orderItems.quantity,
    })
    .from(s.orderItems)
    .where(eq(s.orderItems.orderId, orderId));
  for (const item of items) {
    if (!item.variantId) continue;
    await db
      .update(s.cartItems)
      .set({
        quantity: sql`${s.cartItems.quantity} - ${item.quantity}`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(s.cartItems.cartId, order.cartId),
          eq(s.cartItems.variantId, item.variantId),
          sql`${s.cartItems.quantity} > ${item.quantity}`,
        ),
      );
    await db
      .delete(s.cartItems)
      .where(
        and(
          eq(s.cartItems.cartId, order.cartId),
          eq(s.cartItems.variantId, item.variantId),
          sql`${s.cartItems.quantity} <= ${item.quantity}`,
        ),
      );
  }
  await db
    .update(s.carts)
    .set({ shippingMethodId: null, updatedAt: new Date() })
    .where(eq(s.carts.id, order.cartId));
}

export type OrderView = typeof s.orders.$inferSelect & {
  items: Array<typeof s.orderItems.$inferSelect>;
  payments: Array<
    Pick<
      typeof s.payments.$inferSelect,
      | "id"
      | "provider"
      | "status"
      | "method"
      | "cardBrand"
      | "cardLast4"
      | "installments"
      | "createdAt"
      | "environment"
    >
  >;
  /** Hashes of the extra links sent in emails (shipped, delivered) that still work. */
  linkHashes: string[];
};

export async function loadOrder(
  db: Database,
  where: { id: string } | { number: string },
): Promise<OrderView | null> {
  const [order] = await db
    .select()
    .from(s.orders)
    .where(
      "id" in where
        ? eq(s.orders.id, where.id)
        : eq(s.orders.number, where.number),
    );
  if (!order) return null;
  const [items, payments, links] = await Promise.all([
    db.select().from(s.orderItems).where(eq(s.orderItems.orderId, order.id)),
    db
      .select({
        id: s.payments.id,
        provider: s.payments.provider,
        status: s.payments.status,
        method: s.payments.method,
        cardBrand: s.payments.cardBrand,
        cardLast4: s.payments.cardLast4,
        installments: s.payments.installments,
        createdAt: s.payments.createdAt,
        environment: s.payments.environment,
      })
      .from(s.payments)
      .where(eq(s.payments.orderId, order.id))
      .orderBy(desc(s.payments.createdAt)),
    db
      .select({ hash: s.orderAccessLinks.tokenHash })
      .from(s.orderAccessLinks)
      .where(
        and(
          eq(s.orderAccessLinks.orderId, order.id),
          sql`${s.orderAccessLinks.expiresAt} > now()`,
        ),
      ),
  ]);
  return {
    ...order,
    items,
    payments,
    linkHashes: links.map((link) => link.hash),
  };
}

/**
 * Who may see an order: the signed-in customer it belongs to, whoever holds the link from the order
 * email or the payment return, or the browser whose bag it came from.
 */
export function canView(
  order: Pick<
    typeof s.orders.$inferSelect,
    "userId" | "accessTokenHash" | "cartId"
  > & { linkHashes?: string[] },
  viewer: {
    userId: string | null;
    accessToken: string | null;
    cartId: string | null;
  },
): boolean {
  if (viewer.userId && order.userId === viewer.userId) return true;
  if (viewer.accessToken) {
    const given = sha256(viewer.accessToken);
    if (order.accessTokenHash && given === order.accessTokenHash) return true;
    if (order.linkHashes?.includes(given)) return true;
  }
  return Boolean(viewer.cartId && order.cartId === viewer.cartId);
}

/** A customer's orders, newest first; unpaid attempts that went nowhere are left out. */
export async function customerOrders(db: Database, userId: string) {
  return db
    .select({
      id: s.orders.id,
      number: s.orders.number,
      status: s.orders.status,
      paymentStatus: s.orders.paymentStatus,
      totalMinor: s.orders.totalMinor,
      currency: s.orders.currencyCode,
      placedAt: s.orders.placedAt,
      paidAt: s.orders.paidAt,
    })
    .from(s.orders)
    .where(
      and(
        eq(s.orders.userId, userId),
        sql`(${s.orders.status} NOT IN ('cancelled', 'expired') OR ${s.orders.paidAt} IS NOT NULL)`,
      ),
    )
    .orderBy(desc(s.orders.placedAt))
    .limit(50);
}
