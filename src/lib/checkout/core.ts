import { and, asc, eq, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import type { AddressSnapshot } from "@/db/schema/commerce";
import type { Locale } from "@/i18n/config";
import { pick } from "@/lib/catalog/shared";
import { isCurrencyCode, type CurrencyCode } from "@/lib/money/currencies";
import type { BagView } from "@/lib/bag/core";
import {
  carrierCapabilities,
  isCarrierCode,
  type CarrierCode,
} from "@/lib/shipping/capabilities";
import type { CarrierPrice, PricingBag } from "@/lib/shipping/core";
import {
  discountsFor,
  normalizeCode,
  type BagDiscount,
} from "@/lib/marketing/discounts";
import type { TaxOutcome } from "@/lib/tax/engine";
import { taxFor } from "@/lib/tax/service";

/*
 * Checkout up to payment, independent of Next.js. What the customer has entered so far (email,
 * address, delivery method) is kept on the bag, and every value is checked again each time it is
 * read: a method switched off or a country closed since then simply counts as not chosen.
 */

/** Countries delivery is open to: switched on, in an active zone with at least one active method. */
export async function deliveryCountries(db: Database): Promise<string[]> {
  const rows = await db
    .selectDistinct({ code: s.countries.code })
    .from(s.countries)
    .innerJoin(
      s.shippingZoneCountries,
      eq(s.shippingZoneCountries.countryCode, s.countries.code),
    )
    .innerJoin(
      s.shippingZones,
      and(
        eq(s.shippingZones.id, s.shippingZoneCountries.zoneId),
        eq(s.shippingZones.isActive, true),
      ),
    )
    .innerJoin(
      s.shippingMethods,
      and(
        eq(s.shippingMethods.zoneId, s.shippingZones.id),
        eq(s.shippingMethods.isActive, true),
      ),
    )
    .where(eq(s.countries.isShippingEnabled, true))
    .orderBy(asc(s.countries.code));
  return rows.map((row) => row.code);
}

export type DeliveryOption = {
  id: string;
  name: string;
  kind: "standard" | "express" | "pickup";
  currency: CurrencyCode;
  /** What the customer pays for delivery with this bag: 0 when the free-delivery threshold is reached. */
  priceMinor: number;
  regularMinor: number;
  freeOverMinor: number | null;
  minDays: number | null;
  maxDays: number | null;
  /** "store": the owner's own rate. "carrier": the carrier's live price for this parcel. */
  source: "store" | "carrier";
  carrierCode: CarrierCode | null;
  carrierName: string | null;
  service: string | null;
  serviceName: string | null;
  /** The carrier quote this price came from (carrier prices only). */
  quoteId: string | null;
  /** YYYY-MM-DD, only as the carrier stated it. */
  estimateFrom: string | null;
  estimateTo: string | null;
  /**
   * Who pays import duties when the parcel crosses a border: DAP the customer, on delivery; DDP the
   * store. Carrier prices are asked for DAP.
   */
  incoterm: "DAP" | "DDP";
};

/** Asks carriers for live prices (lib/shipping/service.ts); absent where none are connected. */
export type DeliveryPricer = (input: {
  methods: Array<typeof s.shippingMethods.$inferSelect>;
  destination: AddressSnapshot;
  bag: PricingBag;
}) => Promise<Map<string, CarrierPrice>>;

export type DeliveryChoice = {
  options: DeliveryOption[];
  /** Delivery to this country is priced only in another currency: the bag must be shown in it to choose. */
  pricedIn: CurrencyCode | null;
};

/**
 * Delivery methods for an address and a bag: the store's own rates, and carrier methods priced live
 * by the carrier for this very parcel. A carrier method the carrier did not price is left out; no
 * price or delivery date is ever made up.
 */
export async function deliveryOptions(
  db: Database,
  destination: AddressSnapshot | { countryCode: string },
  bag: Pick<BagView, "currency" | "subtotalMinor"> & {
    lines?: BagView["lines"];
  },
  locale: Locale,
  pricer?: DeliveryPricer,
): Promise<DeliveryChoice> {
  const countryCode = destination.countryCode;
  const rows = await db
    .select({ method: s.shippingMethods })
    .from(s.shippingMethods)
    .innerJoin(
      s.shippingZones,
      and(
        eq(s.shippingZones.id, s.shippingMethods.zoneId),
        eq(s.shippingZones.isActive, true),
      ),
    )
    .innerJoin(
      s.shippingZoneCountries,
      eq(s.shippingZoneCountries.zoneId, s.shippingZones.id),
    )
    .innerJoin(
      s.countries,
      and(
        eq(s.countries.code, s.shippingZoneCountries.countryCode),
        eq(s.countries.isShippingEnabled, true),
      ),
    )
    .where(
      and(
        eq(s.shippingZoneCountries.countryCode, countryCode),
        eq(s.shippingMethods.isActive, true),
      ),
    )
    .orderBy(asc(s.shippingMethods.sort), asc(s.shippingMethods.code));
  const manual = rows
    .map((row) => row.method)
    .filter((method) => method.rateSource === "manual")
    .filter(
      (method) =>
        method.priceMinor != null && isCurrencyCode(method.currencyCode),
    );
  const options = manual
    .filter((method) => method.currencyCode === bag.currency)
    .map((method): DeliveryOption => {
      const free =
        method.freeOverMinor != null &&
        bag.subtotalMinor >= method.freeOverMinor;
      return {
        id: method.id,
        name: pick(method.name, locale),
        kind: method.kind,
        currency: bag.currency,
        priceMinor: free ? 0 : method.priceMinor!,
        regularMinor: method.priceMinor!,
        freeOverMinor: method.freeOverMinor,
        minDays: method.minDeliveryDays,
        maxDays: method.maxDeliveryDays,
        source: "store",
        carrierCode: null,
        carrierName: null,
        service: null,
        serviceName: null,
        quoteId: null,
        estimateFrom: null,
        estimateTo: null,
        incoterm: method.incoterm ?? "DAP",
      };
    });

  const carrierMethods = rows
    .map((row) => row.method)
    .filter(
      (method) =>
        method.rateSource === "carrier" &&
        method.carrierCode !== null &&
        isCarrierCode(method.carrierCode),
    );
  if (pricer && carrierMethods.length > 0 && "line1" in destination) {
    const pricingBag: PricingBag = {
      currency: bag.currency,
      subtotalMinor: bag.subtotalMinor,
      lines: (bag.lines ?? [])
        .filter((line) => line.status === "ok" && line.quantity > 0)
        .map((line) => ({
          variantId: line.variantId,
          quantity: line.quantity,
          unitMinor: Math.round(line.lineMinor / line.quantity),
        })),
    };
    const prices = await pricer({
      methods: carrierMethods,
      destination,
      bag: pricingBag,
    });
    for (const method of carrierMethods) {
      const price = prices.get(method.id);
      if (!price) continue;
      const free =
        method.freeOverMinor != null &&
        method.currencyCode === bag.currency &&
        bag.subtotalMinor >= method.freeOverMinor;
      options.push({
        id: method.id,
        name: pick(method.name, locale),
        kind: method.kind,
        currency: bag.currency,
        priceMinor: free ? 0 : price.amountMinor,
        regularMinor: price.amountMinor,
        freeOverMinor:
          method.currencyCode === bag.currency ? method.freeOverMinor : null,
        minDays: null,
        maxDays: null,
        source: "carrier",
        carrierCode: price.carrierCode,
        carrierName: carrierCapabilities[price.carrierCode].name,
        service: price.service,
        serviceName: price.serviceName,
        quoteId: price.quoteId,
        estimateFrom: price.estimateFrom,
        estimateTo: price.estimateTo,
        incoterm: "DAP",
      });
    }
    const order = new Map(rows.map((row, index) => [row.method.id, index]));
    options.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  }

  const elsewhere = manual.find(
    (method) => method.currencyCode !== bag.currency,
  );
  return {
    options,
    pricedIn:
      options.length === 0 && elsewhere
        ? (elsewhere.currencyCode as CurrencyCode)
        : null,
  };
}

export type CheckoutDraft = {
  email: string | null;
  address: AddressSnapshot | null;
  methodId: string | null;
  /** Order updates to the delivery phone too. */
  updates: "sms" | "whatsapp" | null;
  /** The shopper agreed to one email reminder if they leave without paying. */
  reminder: boolean;
  couponCode: string | null;
  pointsToUse: number;
  marketCode: string | null;
};

export async function readDraft(
  db: Database,
  bagId: string,
): Promise<CheckoutDraft> {
  const [row] = await db
    .select({
      email: s.carts.checkoutEmail,
      address: s.carts.shippingAddress,
      methodId: s.carts.shippingMethodId,
      updates: s.carts.updatesChannel,
      recoveryEmail: s.carts.recoveryEmail,
      couponCode: s.carts.couponCode,
      pointsToUse: s.carts.pointsToUse,
      marketCode: s.carts.marketCode,
    })
    .from(s.carts)
    .where(eq(s.carts.id, bagId));
  return {
    email: row?.email ?? null,
    address: row?.address ?? null,
    methodId: row?.methodId ?? null,
    updates: row?.updates ?? null,
    reminder: Boolean(row?.recoveryEmail && row.recoveryEmail === row.email),
    couponCode: row?.couponCode ?? null,
    pointsToUse: row?.pointsToUse ?? 0,
    marketCode: row?.marketCode ?? null,
  };
}

export async function saveDraft(
  db: Database,
  bagId: string,
  changes: Partial<Omit<CheckoutDraft, "marketCode">> & {
    currency?: CurrencyCode;
  },
): Promise<void> {
  await db
    .update(s.carts)
    .set({
      ...(changes.email !== undefined && { checkoutEmail: changes.email }),
      ...(changes.address !== undefined && {
        shippingAddress: changes.address,
      }),
      ...(changes.methodId !== undefined && {
        shippingMethodId: changes.methodId,
      }),
      ...(changes.updates !== undefined && {
        updatesChannel: changes.updates,
      }),
      ...(changes.couponCode !== undefined && {
        couponCode: changes.couponCode
          ? normalizeCode(changes.couponCode)
          : null,
      }),
      ...(changes.pointsToUse !== undefined && {
        pointsToUse: Math.max(0, Math.floor(changes.pointsToUse)),
      }),
      ...(changes.reminder !== undefined && {
        // The time a reminder went is never cleared: one reminder per bag, however often the box is ticked.
        recoveryEmail: changes.reminder && changes.email ? changes.email : null,
      }),
      ...(changes.currency && { currencyCode: changes.currency }),
      updatedAt: sql`now()`,
    })
    .where(eq(s.carts.id, bagId));
}

export type CheckoutQuote = {
  currency: CurrencyCode;
  subtotalMinor: number;
  /** Off the pieces: the coupon and the points. */
  discountMinor: number;
  /** Delivery as charged (0 when a coupon made it free). */
  deliveryMinor: number | null;
  /** What a free-delivery coupon took off delivery. */
  deliveryDiscountMinor: number;
  /** Tax added on top of the prices shown (0 when prices include it, or before the address is known). */
  addedTaxMinor: number;
  totalMinor: number;
  tax: TaxOutcome | null;
};

/** The amounts so far: pieces, discounts, delivery and, once the address is known, tax. */
export function quote(
  bag: Pick<BagView, "currency" | "subtotalMinor">,
  method: DeliveryOption | null,
  tax: TaxOutcome | null = null,
  discount: Pick<BagDiscount, "discountMinor" | "freeShipping"> | null = null,
): CheckoutQuote {
  const free = Boolean(discount?.freeShipping && method);
  const deliveryMinor = method ? (free ? 0 : method.priceMinor) : null;
  const discountMinor = Math.min(
    discount?.discountMinor ?? 0,
    bag.subtotalMinor,
  );
  const addedTaxMinor = tax?.addedMinor ?? 0;
  return {
    currency: bag.currency,
    subtotalMinor: bag.subtotalMinor,
    discountMinor,
    deliveryMinor,
    deliveryDiscountMinor: free && method ? method.priceMinor : 0,
    addedTaxMinor,
    totalMinor:
      bag.subtotalMinor - discountMinor + (deliveryMinor ?? 0) + addedTaxMinor,
    tax,
  };
}

/** The coupon and points for this bag, as they stand now (each checked again). */
export function bagDiscount(
  db: Database,
  bag: Pick<BagView, "id" | "currency" | "lines">,
  draft: Pick<CheckoutDraft, "couponCode" | "pointsToUse" | "marketCode">,
  who: { userId: string | null; email: string | null },
  method: Pick<DeliveryOption, "priceMinor"> | null,
): Promise<BagDiscount> {
  return discountsFor(db, {
    cartId: bag.id,
    currency: bag.currency,
    marketCode: draft.marketCode,
    lines: bag.lines
      .filter((line) => line.status === "ok" && line.price)
      .map((line) => ({
        variantId: line.variantId,
        amountMinor: line.lineMinor,
        onSale: line.price?.saleMinor != null,
      })),
    couponCode: draft.couponCode,
    pointsToUse: draft.pointsToUse,
    userId: who.userId,
    email: who.email,
    shippingMinor: method?.priceMinor ?? null,
  });
}

/** The tax for a bag delivered to an address with a delivery method (or none chosen yet). */
export function bagTax(
  db: Database,
  bag: Pick<BagView, "currency" | "lines">,
  country: string,
  method: Pick<DeliveryOption, "priceMinor"> | null,
  discount: Pick<BagDiscount, "lineDiscounts" | "freeShipping"> | null = null,
): Promise<TaxOutcome> {
  return taxFor(db, {
    country,
    currency: bag.currency,
    // Tax is on what is really paid for each piece, after its share of any discount.
    lines: bag.lines
      .filter((line) => line.status === "ok")
      .map((line) => ({
        variantId: line.variantId,
        amountMinor:
          line.lineMinor - (discount?.lineDiscounts[line.variantId] ?? 0),
      })),
    shippingMinor: discount?.freeShipping ? 0 : (method?.priceMinor ?? 0),
  });
}
