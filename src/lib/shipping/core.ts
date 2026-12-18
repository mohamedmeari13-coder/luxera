import { createHash } from "node:crypto";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import type { AddressSnapshot } from "@/db/schema/commerce";
import type { ProviderEnvironment } from "@/db/schema/_shared";
import { auditSystem } from "@/lib/audit";
import {
  baseCurrency,
  isCurrencyCode,
  minorUnits,
  type CurrencyCode,
} from "@/lib/money/currencies";
import {
  cancellableStatuses,
  carrierCapabilities,
  finalStatuses,
  isCarrierCode,
  type CarrierCode,
  type ShipmentStatus,
} from "./capabilities";
import {
  CarrierError,
  type CarrierAdapter,
  type CarrierQuote,
  type CarrierWebhookRequest,
  type Commodity,
  type Parcel,
  type Party,
  type TrackingResult,
} from "./types";

/*
 * The shipping engine, independent of Next.js. It prices delivery with the carriers' own rate APIs
 * (never a guess), books parcels for paid orders, keeps each parcel's tracking history and moves the
 * order along: shipped when every piece is on its way, delivered when every parcel has arrived.
 * Carriers without a public API are booked in their own systems and their tracking numbers typed in.
 */

export type CarrierResolver = (code: CarrierCode) => CarrierAdapter | null;

export type ShippingNotice = {
  kind: "shipped" | "delivered";
  shipmentId: string;
};
export type ShippingNotifier = (notice: ShippingNotice) => Promise<void>;
const quiet: ShippingNotifier = async () => {};

/** The owner asked for something the store will not do; the message says why in plain words. */
export class ShippingRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShippingRefused";
  }
}

// ---------------------------------------------------------------- settings

export type StoreOrigin = Party;
export type StoreBox = Parcel;

const ORIGIN_KEY = "shipping.origin";
const BOX_KEY = "shipping.box";

/** Where parcels leave from and the usual box. Both are the owner's facts: nothing is assumed. */
export async function shippingSettings(
  db: Database,
): Promise<{ origin: StoreOrigin | null; box: StoreBox | null }> {
  const rows = await db
    .select({ key: s.systemSettings.key, value: s.systemSettings.value })
    .from(s.systemSettings)
    .where(inArray(s.systemSettings.key, [ORIGIN_KEY, BOX_KEY]));
  const value = (key: string) => rows.find((row) => row.key === key)?.value;
  const origin = value(ORIGIN_KEY) as StoreOrigin | undefined;
  const box = value(BOX_KEY) as StoreBox | undefined;
  return {
    origin: origin && originProblems(origin).length === 0 ? origin : null,
    box: box && boxProblems(box).length === 0 ? box : null,
  };
}

export function originProblems(origin: Partial<StoreOrigin>): string[] {
  const problems: string[] = [];
  if (!origin.name?.trim()) problems.push("a sender name");
  if (!origin.phone || !/^\+[1-9]\d{7,14}$/.test(origin.phone))
    problems.push("a phone number in international form (+972…)");
  if (!origin.line1?.trim()) problems.push("a street address");
  if (!origin.city?.trim()) problems.push("a city");
  if (!origin.countryCode || !/^[A-Z]{2}$/.test(origin.countryCode))
    problems.push("a two-letter country code");
  if (
    origin.email !== undefined &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(origin.email)
  )
    problems.push("a valid email address");
  return problems;
}

export function boxProblems(box: Partial<StoreBox>): string[] {
  const whole = (value: unknown, max: number) =>
    typeof value === "number" &&
    Number.isInteger(value) &&
    value > 0 &&
    value <= max;
  const problems: string[] = [];
  if (
    !whole(box.lengthMm, 2000) ||
    !whole(box.widthMm, 2000) ||
    !whole(box.heightMm, 2000)
  )
    problems.push("the box size in millimetres (each side 1 to 2000)");
  if (!whole(box.weightGrams, 30000))
    problems.push("the empty box and packing weight in grams (1 to 30000)");
  return problems;
}

async function saveSetting(db: Database, key: string, value: unknown) {
  await db
    .insert(s.systemSettings)
    .values({ key, value })
    .onConflictDoUpdate({
      target: s.systemSettings.key,
      set: { value, updatedAt: sql`now()` },
    });
}

export async function saveOrigin(
  db: Database,
  origin: StoreOrigin,
): Promise<void> {
  const problems = originProblems(origin);
  if (problems.length > 0)
    throw new ShippingRefused(
      `The store address needs ${problems.join(", ")}.`,
    );
  await saveSetting(db, ORIGIN_KEY, origin);
}

export async function saveBox(db: Database, box: StoreBox): Promise<void> {
  const problems = boxProblems(box);
  if (problems.length > 0)
    throw new ShippingRefused(`The box needs ${problems.join(", ")}.`);
  await saveSetting(db, BOX_KEY, box);
}

// ---------------------------------------------------------------- parcels and dates

export type PackedLine = {
  sku: string;
  title: string;
  quantity: number;
  unitMinor: number;
  weightGrams: number | null;
  hsCode: string | null;
  originCountry: string | null;
};

/** The usual box holding these pieces; null when any piece has no weight (nothing is guessed). */
export function parcelFor(lines: PackedLine[], box: StoreBox): Parcel | null {
  let grams = box.weightGrams;
  for (const line of lines) {
    if (line.weightGrams === null || line.weightGrams <= 0) return null;
    grams += line.weightGrams * line.quantity;
  }
  return { ...box, weightGrams: grams };
}

export function commoditiesFor(lines: PackedLine[]): Commodity[] {
  return lines.map((line) => ({
    sku: line.sku,
    description: line.title,
    quantity: line.quantity,
    unitValueMinor: line.unitMinor,
    weightGrams: line.weightGrams ?? 0,
    hsCode: line.hsCode,
    originCountry: line.originCountry,
  }));
}

/** Pieces a customs declaration cannot go without: weight, HS code and country of origin. */
export function customsGaps(lines: PackedLine[]): string[] {
  return lines
    .filter((line) => !line.weightGrams || !line.hsCode || !line.originCountry)
    .map((line) => line.sku);
}

/** The next working day for a parcel leaving Israel (Friday and Saturday skipped), YYYY-MM-DD. */
export function nextShipDate(now: Date = new Date()): string {
  const day = new Date(now.getTime() + 24 * 3600_000);
  while ([5, 6].includes(day.getUTCDay())) day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------- live rates at checkout

export const QUOTE_MINUTES = 30;
/** A quote must still have this long to live to be shown or charged, so it cannot lapse mid-payment. */
const QUOTE_MARGIN_MINUTES = 5;

export type CarrierPrice = {
  quoteId: string;
  carrierCode: CarrierCode;
  service: string;
  serviceName: string | null;
  amountMinor: number;
  estimateFrom: string | null;
  estimateTo: string | null;
  transitDays: number | null;
};

type MethodRow = typeof s.shippingMethods.$inferSelect;

/** What a carrier-priced method needs from the bag. */
export type PricingBag = {
  currency: CurrencyCode;
  subtotalMinor: number;
  lines: Array<{ variantId: string; quantity: number; unitMinor: number }>;
};

/** Converts a carrier's price to the bag's currency with the owner's exchange rates, rounding up. */
export async function convertCarrierPrice(
  db: Database,
  amountMinor: number,
  from: CurrencyCode,
  to: CurrencyCode,
): Promise<{ amountMinor: number; rate: number | null } | null> {
  if (from === to) return { amountMinor, rate: null };
  const rateFor = async (currency: CurrencyCode) => {
    if (currency === baseCurrency) return 1;
    const [row] = await db
      .select({ rate: s.exchangeRates.rate })
      .from(s.exchangeRates)
      .where(
        and(
          eq(s.exchangeRates.baseCurrency, baseCurrency),
          eq(s.exchangeRates.quoteCurrency, currency),
          sql`${s.exchangeRates.validFrom} <= now()`,
        ),
      )
      .orderBy(desc(s.exchangeRates.validFrom))
      .limit(1);
    const rate = Number(row?.rate);
    return rate > 0 && Number.isFinite(rate) ? rate : null;
  };
  const [fromRate, toRate] = await Promise.all([rateFor(from), rateFor(to)]);
  if (!fromRate || !toRate) return null;
  const rate = toRate / fromRate;
  const major = amountMinor / 10 ** minorUnits[from];
  const converted = Math.ceil(major * rate * 10 ** minorUnits[to] - 1e-9);
  return { amountMinor: converted, rate };
}

async function packedLines(
  db: Database,
  lines: PricingBag["lines"],
): Promise<PackedLine[]> {
  if (lines.length === 0) return [];
  const rows = await db
    .select({
      variantId: s.productVariants.id,
      sku: s.productVariants.sku,
      variantWeight: s.productVariants.weightGrams,
      productWeight: s.products.weightGrams,
      hsCode: s.products.hsCode,
      origin: s.products.countryOfOrigin,
      title: s.productTranslations.title,
    })
    .from(s.productVariants)
    .innerJoin(s.products, eq(s.products.id, s.productVariants.productId))
    .leftJoin(
      s.productTranslations,
      and(
        eq(s.productTranslations.productId, s.products.id),
        eq(s.productTranslations.locale, "en"),
      ),
    )
    .where(
      inArray(
        s.productVariants.id,
        lines.map((line) => line.variantId),
      ),
    );
  const byId = new Map(rows.map((row) => [row.variantId, row]));
  return lines.map((line) => {
    const row = byId.get(line.variantId);
    return {
      sku: row?.sku ?? line.variantId,
      // Customs papers are written in English.
      title: row?.title ?? row?.sku ?? "Jewellery",
      quantity: line.quantity,
      unitMinor: line.unitMinor,
      weightGrams: row?.variantWeight ?? row?.productWeight ?? null,
      hsCode: row?.hsCode ?? null,
      originCountry: row?.origin ?? null,
    };
  });
}

function requestHash(parts: unknown): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

/** Carriers that failed a moment ago are not asked again for two minutes (a slow carrier must not slow every page). */
const resting = new Map<string, number>();

/**
 * Prices carrier methods for one destination and bag, from the carrier's own rate API. A method is
 * left out when its carrier is off, has no keys, did not answer, does not offer the service, or its
 * price cannot be put in the bag's currency. Answers are kept for 30 minutes so the price shown is
 * the price charged.
 */
export async function priceCarrierMethods(
  db: Database,
  input: {
    methods: MethodRow[];
    destination: AddressSnapshot;
    bag: PricingBag;
    mode: ProviderEnvironment;
    resolve: CarrierResolver;
    enabled: CarrierCode[];
    now?: Date;
  },
): Promise<Map<string, CarrierPrice>> {
  const prices = new Map<string, CarrierPrice>();
  const methods = input.methods.filter(
    (method) =>
      method.rateSource === "carrier" &&
      method.carrierCode !== null &&
      isCarrierCode(method.carrierCode) &&
      carrierCapabilities[method.carrierCode].rates &&
      input.enabled.includes(method.carrierCode),
  );
  if (methods.length === 0 || input.bag.lines.length === 0) return prices;
  const { origin, box } = await shippingSettings(db);
  if (!origin || !box) return prices;
  const lines = await packedLines(db, input.bag.lines);
  const parcel = parcelFor(lines, box);
  if (!parcel) return prices;

  const now = input.now ?? new Date();
  const destination = {
    name: input.destination.fullName,
    line1: input.destination.line1,
    city: input.destination.city,
    postalCode: input.destination.postalCode,
    region: input.destination.region,
    countryCode: input.destination.countryCode,
  };
  const byCarrier = new Map<CarrierCode, MethodRow[]>();
  for (const method of methods) {
    const code = method.carrierCode as CarrierCode;
    byCarrier.set(code, [...(byCarrier.get(code) ?? []), method]);
  }

  await Promise.all(
    [...byCarrier.entries()].map(async ([code, carrierMethods]) => {
      const adapter = input.resolve(code);
      if (!adapter) return;
      const hash = requestHash({
        mode: input.mode,
        code,
        origin: [origin.countryCode, origin.city, origin.postalCode ?? ""],
        destination,
        parcel,
        value: input.bag.subtotalMinor,
        currency: input.bag.currency,
      });
      // Fresh quotes already asked for.
      const kept = await db
        .select()
        .from(s.shippingQuotes)
        .where(
          and(
            inArray(
              s.shippingQuotes.methodId,
              carrierMethods.map((method) => method.id),
            ),
            eq(s.shippingQuotes.requestHash, hash),
            gt(
              s.shippingQuotes.expiresAt,
              new Date(now.getTime() + QUOTE_MARGIN_MINUTES * 60_000),
            ),
          ),
        )
        .orderBy(desc(s.shippingQuotes.createdAt));
      const missing = carrierMethods.filter(
        (method) => !kept.some((quote) => quote.methodId === method.id),
      );
      for (const quote of kept) {
        if (prices.has(quote.methodId)) continue;
        prices.set(quote.methodId, {
          quoteId: quote.id,
          carrierCode: code,
          service: quote.service,
          serviceName: quote.serviceName,
          amountMinor: quote.amountMinor,
          estimateFrom: quote.estimateFrom,
          estimateTo: quote.estimateTo,
          transitDays: quote.transitDays,
        });
      }
      if (missing.length === 0) return;
      const restKey = `${input.mode}:${code}:${hash}`;
      if ((resting.get(restKey) ?? 0) > now.getTime()) return;

      let quotes: CarrierQuote[];
      try {
        quotes = await adapter.quote({
          origin,
          destination,
          parcel,
          contentsValueMinor: input.bag.subtotalMinor,
          currency: input.bag.currency,
          commodities: commoditiesFor(lines),
          shipDate: nextShipDate(now),
          incoterm: "DAP",
        });
      } catch (error) {
        if (!(error instanceof CarrierError)) throw error;
        resting.set(restKey, now.getTime() + 2 * 60_000);
        return;
      }
      for (const method of missing) {
        const quote = quotes.find((q) => q.service === method.carrierService);
        if (!quote) continue;
        const converted = await convertCarrierPrice(
          db,
          quote.amountMinor,
          quote.currency,
          input.bag.currency,
        );
        if (!converted) continue;
        const [row] = await db
          .insert(s.shippingQuotes)
          .values({
            methodId: method.id,
            carrierCode: code,
            environment: input.mode,
            requestHash: hash,
            service: quote.service,
            serviceName: quote.serviceName,
            carrierCurrency: quote.currency,
            carrierAmountMinor: quote.amountMinor,
            currencyCode: input.bag.currency,
            amountMinor: converted.amountMinor,
            exchangeRate:
              converted.rate === null ? null : String(converted.rate),
            estimateFrom: quote.estimateFrom,
            estimateTo: quote.estimateTo,
            transitDays: quote.transitDays,
            expiresAt: new Date(now.getTime() + QUOTE_MINUTES * 60_000),
          })
          .returning({ id: s.shippingQuotes.id });
        prices.set(method.id, {
          quoteId: row!.id,
          carrierCode: code,
          service: quote.service,
          serviceName: quote.serviceName,
          amountMinor: converted.amountMinor,
          estimateFrom: quote.estimateFrom,
          estimateTo: quote.estimateTo,
          transitDays: quote.transitDays,
        });
      }
    }),
  );
  return prices;
}

/** Old quotes are only clutter: they are never charged once expired. */
export async function purgeExpiredQuotes(
  db: Database,
  now = new Date(),
): Promise<number> {
  const removed = await db
    .delete(s.shippingQuotes)
    .where(
      lt(s.shippingQuotes.expiresAt, new Date(now.getTime() - 24 * 3600_000)),
    )
    .returning({ id: s.shippingQuotes.id });
  return removed.length;
}

// ---------------------------------------------------------------- shipments

type OrderRow = typeof s.orders.$inferSelect;
type ShipmentRow = typeof s.shipments.$inferSelect;

const SHIPPABLE_ORDER: OrderRow["status"][] = [
  "paid",
  "processing",
  "ready_to_ship",
  "shipped",
];
const PAID: OrderRow["paymentStatus"][] = ["paid", "partially_refunded"];

async function lockedOrder(tx: Database, orderId: string) {
  const [order] = await tx
    .select()
    .from(s.orders)
    .where(eq(s.orders.id, orderId))
    .for("update");
  if (!order) throw new ShippingRefused("There is no such order.");
  return order;
}

/** How many of each order line are already in a parcel that is on its way (or about to be). */
async function inParcels(tx: Database, orderId: string, isReturn: boolean) {
  const rows = await tx
    .select({
      orderItemId: s.shipmentItems.orderItemId,
      quantity: sql<number>`sum(${s.shipmentItems.quantity})::int`,
    })
    .from(s.shipmentItems)
    .innerJoin(s.shipments, eq(s.shipments.id, s.shipmentItems.shipmentId))
    .where(
      and(
        eq(s.shipments.orderId, orderId),
        eq(s.shipments.isReturn, isReturn),
        sql`${s.shipments.status} <> 'cancelled'`,
      ),
    )
    .groupBy(s.shipmentItems.orderItemId);
  return new Map(rows.map((row) => [row.orderItemId, row.quantity]));
}

function partyFromOrder(order: OrderRow): Party {
  const address = order.shippingAddress;
  if (!address) throw new ShippingRefused("The order has no delivery address.");
  const phone = address.phone ?? order.phone;
  if (!phone)
    throw new ShippingRefused(
      "The order has no phone number, and carriers need one to deliver. Ask the customer for it first.",
    );
  return {
    name: address.fullName,
    company: address.company,
    phone,
    email: order.email,
    line1: address.line1,
    line2: address.line2,
    city: address.city,
    region: address.region,
    postalCode: address.postalCode,
    countryCode: address.countryCode,
  };
}

type Actor = { label: string };

export type ShipmentRequest = {
  orderId: string;
  carrierCode: CarrierCode;
  /** The carrier's service code; by default the one the customer chose at checkout. */
  service?: string;
  /** By default: the store's box holding the pieces, weighed from the catalogue. */
  parcel?: Parcel;
  direction?: "outbound" | "return";
  mode: ProviderEnvironment;
  actor: Actor;
};

export type BookedShipment = {
  shipmentId: string;
  trackingNumber: string;
  documents: Array<{ id: string; kind: string; contentType: string }>;
};

/**
 * Books a parcel with a connected carrier and stores its label: every piece not yet sent (or, for a
 * return, every piece sent). Only for paid orders; the database refuses otherwise too.
 */
export async function createShipment(
  db: Database,
  resolve: CarrierResolver,
  request: ShipmentRequest,
  notify: ShippingNotifier = quiet,
): Promise<BookedShipment> {
  const direction = request.direction ?? "outbound";
  const capabilities = carrierCapabilities[request.carrierCode];
  if (capabilities.booking !== "api" || !capabilities.labels)
    throw new ShippingRefused(
      `${capabilities.name} parcels are booked in ${capabilities.name}'s own system; then record the tracking number.`,
    );
  if (direction === "return" && !capabilities.returns)
    throw new ShippingRefused(
      `${capabilities.name} return labels are not made from the store.`,
    );
  const adapter = resolve(request.carrierCode);
  if (!adapter)
    throw new ShippingRefused(
      `${capabilities.name} has no keys for ${request.mode} mode on this server.`,
    );
  const { origin, box } = await shippingSettings(db);
  if (!origin)
    throw new ShippingRefused(
      "Set the store's sending address first (npm run shipping -- origin …).",
    );

  const prepared = await db.transaction(async (tx) => {
    const order = await lockedOrder(tx, request.orderId);
    if (direction === "outbound") {
      if (
        !SHIPPABLE_ORDER.includes(order.status) ||
        !PAID.includes(order.paymentStatus)
      )
        throw new ShippingRefused(
          `Order ${order.number} is ${order.status.replace(/_/g, " ")}; only paid orders are shipped.`,
        );
    } else if (!order.paidAt) {
      throw new ShippingRefused(
        `Order ${order.number} was never paid; there is nothing to return.`,
      );
    }
    const items = await tx
      .select()
      .from(s.orderItems)
      .where(eq(s.orderItems.orderId, order.id))
      .orderBy(asc(s.orderItems.id));
    const sent = await inParcels(tx, order.id, false);
    const back =
      direction === "return" ? await inParcels(tx, order.id, true) : null;
    const chosen = items
      .map((item) => ({
        item,
        quantity:
          direction === "outbound"
            ? item.quantity - (sent.get(item.id) ?? 0)
            : (sent.get(item.id) ?? 0) - (back!.get(item.id) ?? 0),
      }))
      .filter((entry) => entry.quantity > 0);
    if (chosen.length === 0)
      throw new ShippingRefused(
        direction === "outbound"
          ? `Every piece of order ${order.number} is already in a parcel.`
          : `No piece of order ${order.number} is out to be returned.`,
      );
    const lines: PackedLine[] = chosen.map(({ item, quantity }) => ({
      sku: item.sku,
      title: item.title,
      quantity,
      unitMinor: item.unitPriceMinor,
      weightGrams: item.weightGrams,
      hsCode: item.hsCode,
      originCountry: item.countryOfOrigin,
    }));
    const customer = partyFromOrder(order);
    const international = customer.countryCode !== origin.countryCode;
    if (international) {
      const gaps = customsGaps(lines);
      if (gaps.length > 0)
        throw new ShippingRefused(
          `Customs needs a weight, HS code and country of origin for ${gaps.join(", ")}.`,
        );
    }
    const parcel = request.parcel ?? (box ? parcelFor(lines, box) : null);
    if (!parcel)
      throw new ShippingRefused(
        "The parcel's weight is unknown: give it (--weight, --size) or set the store box and every piece's weight.",
      );
    const snapshot = order.shippingMethod;
    const service =
      request.service ??
      (snapshot?.carrierCode === request.carrierCode ? snapshot.service : null);
    if (!service)
      throw new ShippingRefused(
        `Say which ${capabilities.name} service to use (--service).`,
      );
    if (!isCurrencyCode(order.currencyCode))
      throw new ShippingRefused(
        "The order's currency is not one the store uses.",
      );

    const [shipment] = await tx
      .insert(s.shipments)
      .values({
        orderId: order.id,
        isReturn: direction === "return",
        carrierCode: request.carrierCode,
        environment: request.mode,
        bookedVia: "api",
        service,
        status: "pending",
        incoterm: order.incoterm ?? "DAP",
        declaredValueMinor: lines.reduce(
          (sum, line) => sum + line.unitMinor * line.quantity,
          0,
        ),
        declaredCurrency: order.currencyCode,
        weightGrams: parcel.weightGrams,
        lengthMm: parcel.lengthMm,
        widthMm: parcel.widthMm,
        heightMm: parcel.heightMm,
      })
      .returning();
    await tx.insert(s.shipmentItems).values(
      chosen.map(({ item, quantity }) => ({
        shipmentId: shipment!.id,
        orderItemId: item.id,
        quantity,
      })),
    );
    return { order, shipment: shipment!, lines, parcel, service, customer };
  });

  const { order, shipment, lines, parcel, service, customer } = prepared;
  const currency = order.currencyCode as CurrencyCode;
  let booked;
  try {
    booked = await adapter.createShipment({
      origin,
      destination: direction === "outbound" ? customer : origin,
      parcel,
      contentsValueMinor: shipment.declaredValueMinor ?? 0,
      currency,
      commodities: commoditiesFor(lines),
      shipDate: nextShipDate(),
      incoterm: (order.incoterm ?? "DAP") as "DAP" | "DDP",
      reference: order.number,
      service,
      shipper: direction === "outbound" ? origin : customer,
      receiver: direction === "outbound" ? customer : origin,
      direction,
    });
  } catch (error) {
    // Nothing was booked: the parcel never existed.
    await db.delete(s.shipments).where(eq(s.shipments.id, shipment.id));
    if (error instanceof CarrierError) throw new ShippingRefused(error.message);
    throw error;
  }

  const documents = await db.transaction(async (tx) => {
    await tx
      .update(s.shipments)
      .set({
        status: "registered",
        trackingNumber: booked.trackingNumber,
        carrierShipmentId: booked.carrierShipmentId,
        carrierEstimateFrom: booked.estimateFrom,
        carrierEstimateTo: booked.estimateTo,
        shippedAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(eq(s.shipments.id, shipment.id));
    const stored = booked.documents.length
      ? await tx
          .insert(s.shipmentDocuments)
          .values(
            booked.documents.map((document) => ({
              shipmentId: shipment.id,
              kind: document.kind,
              contentType: document.contentType,
              data: document.data,
            })),
          )
          .returning({
            id: s.shipmentDocuments.id,
            kind: s.shipmentDocuments.kind,
            contentType: s.shipmentDocuments.contentType,
          })
      : [];
    await tx.insert(s.shipmentEvents).values({
      shipmentId: shipment.id,
      status: "registered",
      carrierStatusCode: "LABEL",
      description: "Label created",
      occurredAt: new Date(),
      source: "manual",
    });
    await syncOrder(tx, order.id);
    await auditSystem(tx, {
      action:
        direction === "outbound" ? "shipment.booked" : "shipment.return_booked",
      entityType: "order",
      entityId: order.id,
      details: {
        shipmentId: shipment.id,
        carrier: request.carrierCode,
        service,
        trackingNumber: booked.trackingNumber,
        by: request.actor.label,
      },
    });
    return stored;
  });

  if (direction === "outbound")
    await notify({ kind: "shipped", shipmentId: shipment.id });
  if (adapter.subscribe)
    await adapter
      .subscribe(booked.trackingNumber, origin.countryCode)
      .catch(() => {
        // Pushes are a convenience: the tracking job asks the carrier anyway.
      });
  return {
    shipmentId: shipment.id,
    trackingNumber: booked.trackingNumber,
    documents,
  };
}

/**
 * A parcel booked in the carrier's own system (HFD, Israel Post, or any carrier by hand): the
 * tracking number is typed in and the customer is told.
 */
export async function recordShipment(
  db: Database,
  request: {
    orderId: string;
    carrierCode: CarrierCode;
    trackingNumber: string;
    direction?: "outbound" | "return";
    mode: ProviderEnvironment;
    actor: Actor;
  },
  notify: ShippingNotifier = quiet,
): Promise<{ shipmentId: string }> {
  const trackingNumber = request.trackingNumber.trim().toUpperCase();
  if (!/^[A-Z0-9-]{6,40}$/.test(trackingNumber))
    throw new ShippingRefused(
      "A tracking number is 6 to 40 letters and digits.",
    );
  const direction = request.direction ?? "outbound";
  const shipmentId = await db.transaction(async (tx) => {
    const order = await lockedOrder(tx, request.orderId);
    if (
      direction === "outbound" &&
      (!SHIPPABLE_ORDER.includes(order.status) ||
        !PAID.includes(order.paymentStatus))
    )
      throw new ShippingRefused(
        `Order ${order.number} is ${order.status.replace(/_/g, " ")}; only paid orders are shipped.`,
      );
    if (direction === "return" && !order.paidAt)
      throw new ShippingRefused(
        `Order ${order.number} was never paid; there is nothing to return.`,
      );
    const [taken] = await tx
      .select({ id: s.shipments.id })
      .from(s.shipments)
      .where(
        and(
          eq(s.shipments.carrierCode, request.carrierCode),
          eq(s.shipments.trackingNumber, trackingNumber),
        ),
      );
    if (taken)
      throw new ShippingRefused("That tracking number is already recorded.");
    const items = await tx
      .select()
      .from(s.orderItems)
      .where(eq(s.orderItems.orderId, order.id));
    const sent = await inParcels(tx, order.id, false);
    const back = await inParcels(tx, order.id, true);
    const chosen = items
      .map((item) => ({
        item,
        quantity:
          direction === "outbound"
            ? item.quantity - (sent.get(item.id) ?? 0)
            : (sent.get(item.id) ?? 0) - (back.get(item.id) ?? 0),
      }))
      .filter((entry) => entry.quantity > 0);
    if (chosen.length === 0)
      throw new ShippingRefused(
        direction === "outbound"
          ? `Every piece of order ${order.number} is already in a parcel.`
          : `No piece of order ${order.number} is out to be returned.`,
      );
    const [shipment] = await tx
      .insert(s.shipments)
      .values({
        orderId: order.id,
        isReturn: direction === "return",
        carrierCode: request.carrierCode,
        environment: request.mode,
        bookedVia: "manual",
        status: "registered",
        trackingNumber,
        shippedAt: sql`now()`,
      })
      .returning({ id: s.shipments.id });
    await tx.insert(s.shipmentItems).values(
      chosen.map(({ item, quantity }) => ({
        shipmentId: shipment!.id,
        orderItemId: item.id,
        quantity,
      })),
    );
    await tx.insert(s.shipmentEvents).values({
      shipmentId: shipment!.id,
      status: "registered",
      carrierStatusCode: "RECORDED",
      description: "Tracking number recorded",
      occurredAt: new Date(),
      source: "manual",
    });
    await syncOrder(tx, order.id);
    await auditSystem(tx, {
      action: "shipment.recorded",
      entityType: "order",
      entityId: order.id,
      details: {
        shipmentId: shipment!.id,
        carrier: request.carrierCode,
        trackingNumber,
        direction,
        by: request.actor.label,
      },
    });
    return shipment!.id;
  });
  if (direction === "outbound") await notify({ kind: "shipped", shipmentId });
  return { shipmentId };
}

/**
 * Cancels a parcel the carrier has not picked up. A connected carrier's label is voided with the
 * carrier first; DHL Express has no such call, so its label is simply not handed over.
 */
export async function cancelShipment(
  db: Database,
  resolve: CarrierResolver,
  shipmentId: string,
  actor: Actor,
): Promise<{ voidedWithCarrier: boolean }> {
  const [shipment] = await db
    .select()
    .from(s.shipments)
    .where(eq(s.shipments.id, shipmentId));
  if (!shipment) throw new ShippingRefused("There is no such parcel.");
  if (!cancellableStatuses.includes(shipment.status))
    throw new ShippingRefused(
      `This parcel is ${shipment.status.replace(/_/g, " ")}; it can only be cancelled before the carrier has it.`,
    );
  let voided = false;
  const code = shipment.carrierCode as CarrierCode;
  if (
    shipment.bookedVia === "api" &&
    carrierCapabilities[code].cancellation &&
    shipment.trackingNumber
  ) {
    const adapter = resolve(code);
    if (!adapter?.cancelShipment)
      throw new ShippingRefused(
        `${carrierCapabilities[code].name} has no keys on this server.`,
      );
    const { origin } = await shippingSettings(db);
    try {
      await adapter.cancelShipment({
        trackingNumber: shipment.trackingNumber,
        carrierShipmentId: shipment.carrierShipmentId,
        originCountry: origin?.countryCode ?? "IL",
      });
    } catch (error) {
      if (error instanceof CarrierError)
        throw new ShippingRefused(error.message);
      throw error;
    }
    voided = true;
  }
  await db.transaction(async (tx) => {
    await tx
      .update(s.shipments)
      .set({
        status: "cancelled",
        cancelledAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(eq(s.shipments.id, shipment.id));
    await tx.insert(s.shipmentEvents).values({
      shipmentId: shipment.id,
      status: "cancelled",
      carrierStatusCode: "CANCELLED",
      description: voided
        ? "Label voided with the carrier"
        : "Cancelled by the store",
      occurredAt: new Date(),
      source: "manual",
    });
    await syncOrder(tx, shipment.orderId);
    await auditSystem(tx, {
      action: "shipment.cancelled",
      entityType: "order",
      entityId: shipment.orderId,
      details: {
        shipmentId: shipment.id,
        voidedWithCarrier: voided,
        by: actor.label,
      },
    });
  });
  return { voidedWithCarrier: voided };
}

// ---------------------------------------------------------------- tracking

/** Where a parcel stands after these events: the latest word wins, but an arrival is not undone by a stray scan. */
export function statusFromEvents(
  current: ShipmentStatus,
  events: Array<{ status: ShipmentStatus; occurredAt: Date }>,
): ShipmentStatus {
  if (current === "cancelled") return current;
  const sorted = [...events].sort(
    (a, b) => a.occurredAt.getTime() - b.occurredAt.getTime(),
  );
  const latest = sorted.at(-1);
  if (!latest) return current;
  const returned = sorted.some(
    (event) => event.status === "returned_to_sender",
  );
  if (returned && latest.status !== "delivered") return "returned_to_sender";
  if (
    sorted.some((event) => event.status === "delivered") &&
    latest.status !== "returned_to_sender"
  )
    return "delivered";
  return latest.status;
}

/** Stores a carrier's tracking answer (each event once) and moves the parcel and its order along. */
export async function applyTracking(
  db: Database,
  shipmentId: string,
  result: TrackingResult,
  source: "webhook" | "poll" | "manual",
  notify: ShippingNotifier = quiet,
  webhookEventId: string | null = null,
): Promise<{ status: ShipmentStatus; changed: boolean }> {
  const outcome = await db.transaction(async (tx) => {
    const [shipment] = await tx
      .select()
      .from(s.shipments)
      .where(eq(s.shipments.id, shipmentId))
      .for("update");
    if (!shipment) throw new ShippingRefused("There is no such parcel.");
    if (result.events.length > 0)
      await tx
        .insert(s.shipmentEvents)
        .values(
          result.events.map((event) => ({
            shipmentId,
            status: event.status,
            carrierStatusCode: event.code.slice(0, 40),
            description: event.description.slice(0, 300),
            location: event.location?.slice(0, 120) ?? null,
            occurredAt: event.occurredAt,
            source,
            webhookEventId,
          })),
        )
        .onConflictDoNothing();
    const history = await tx
      .select({
        status: s.shipmentEvents.status,
        occurredAt: s.shipmentEvents.occurredAt,
        description: s.shipmentEvents.description,
        source: s.shipmentEvents.source,
      })
      .from(s.shipmentEvents)
      .where(eq(s.shipmentEvents.shipmentId, shipmentId));
    const carrierHistory = history.filter((event) => event.source !== "manual");
    const status = statusFromEvents(shipment.status, carrierHistory);
    const latest = [...carrierHistory].sort(
      (a, b) => b.occurredAt.getTime() - a.occurredAt.getTime(),
    )[0];
    const deliveredAt =
      status === "delivered"
        ? (carrierHistory
            .filter((event) => event.status === "delivered")
            .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime())[0]
            ?.occurredAt ?? new Date())
        : null;
    await tx
      .update(s.shipments)
      .set({
        status,
        statusDetail: latest?.description ?? shipment.statusDetail,
        carrierEstimateFrom:
          result.estimateFrom ?? shipment.carrierEstimateFrom,
        carrierEstimateTo: result.estimateTo ?? shipment.carrierEstimateTo,
        deliveredAt: deliveredAt ?? shipment.deliveredAt,
        lastTrackedAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(eq(s.shipments.id, shipmentId));
    if (status !== shipment.status) await syncOrder(tx, shipment.orderId);
    return {
      status,
      changed: status !== shipment.status,
      arrived:
        status === "delivered" &&
        shipment.status !== "delivered" &&
        !shipment.isReturn,
    };
  });
  if (outcome.arrived) await notify({ kind: "delivered", shipmentId });
  return { status: outcome.status, changed: outcome.changed };
}

/**
 * For carriers that report no tracking to the store (HFD, Israel Post): staff say the parcel was
 * handed to the carrier or has arrived. A carrier that reports tracking itself is asked instead, so
 * its word is never overruled by hand. A parcel only moves forward.
 */
export async function markShipment(
  db: Database,
  shipmentId: string,
  status: "in_transit" | "delivered",
  actor: Actor,
  notify: ShippingNotifier = quiet,
): Promise<void> {
  const arrived = await db.transaction(async (tx) => {
    const [shipment] = await tx
      .select()
      .from(s.shipments)
      .where(eq(s.shipments.id, shipmentId))
      .for("update");
    if (!shipment) throw new ShippingRefused("There is no such parcel.");
    const code = shipment.carrierCode as CarrierCode;
    if (isCarrierCode(code) && carrierCapabilities[code].tracking)
      throw new ShippingRefused(
        `${carrierCapabilities[code].name} reports where its parcels are: ask it for the latest instead.`,
      );
    const order: ShipmentStatus[] = [
      "pending",
      "label_created",
      "registered",
      "in_transit",
      "out_for_delivery",
      "delivered",
    ];
    const from = order.indexOf(shipment.status);
    if (from === -1 || from >= order.indexOf(status))
      throw new ShippingRefused(
        `This parcel is ${shipment.status.replace(/_/g, " ")}; it cannot be marked ${status.replace(/_/g, " ")}.`,
      );
    await tx.insert(s.shipmentEvents).values({
      shipmentId: shipment.id,
      status,
      carrierStatusCode: "STAFF",
      description:
        status === "delivered"
          ? `Marked delivered by ${actor.label}`
          : `Marked handed to the carrier by ${actor.label}`,
      occurredAt: new Date(),
      source: "manual",
    });
    await tx
      .update(s.shipments)
      .set({
        status,
        statusDetail: status === "delivered" ? "Delivered" : "With the carrier",
        shippedAt: shipment.shippedAt ?? sql`now()`,
        deliveredAt: status === "delivered" ? sql`now()` : null,
        updatedAt: sql`now()`,
      })
      .where(eq(s.shipments.id, shipment.id));
    await syncOrder(tx, shipment.orderId);
    await auditSystem(tx, {
      action: "shipment.marked",
      entityType: "order",
      entityId: shipment.orderId,
      details: { shipmentId: shipment.id, status, by: actor.label },
    });
    return status === "delivered" && !shipment.isReturn;
  });
  if (arrived) await notify({ kind: "delivered", shipmentId });
}

/** Asks the carrier where a parcel is now. */
export async function refreshTracking(
  db: Database,
  resolve: CarrierResolver,
  shipmentId: string,
  source: "webhook" | "poll" | "manual",
  notify: ShippingNotifier = quiet,
  webhookEventId: string | null = null,
): Promise<{ status: ShipmentStatus; changed: boolean } | null> {
  const [shipment] = await db
    .select()
    .from(s.shipments)
    .where(eq(s.shipments.id, shipmentId));
  if (!shipment?.trackingNumber || !isCarrierCode(shipment.carrierCode))
    return null;
  if (!carrierCapabilities[shipment.carrierCode].tracking) return null;
  const adapter = resolve(shipment.carrierCode);
  if (!adapter || adapter.mode !== shipment.environment) return null;
  const result = await adapter.track(shipment.trackingNumber);
  if (!result.found) {
    await db
      .update(s.shipments)
      .set({ lastTrackedAt: sql`now()` })
      .where(eq(s.shipments.id, shipmentId));
    return { status: shipment.status, changed: false };
  }
  return applyTracking(db, shipmentId, result, source, notify, webhookEventId);
}

/**
 * The tracking job: parcels on their way with a carrier whose API reports tracking, each asked about
 * at most every two hours, a few at a time.
 */
export async function trackOpenShipments(
  db: Database,
  resolve: CarrierResolver,
  mode: ProviderEnvironment,
  notify: ShippingNotifier = quiet,
  options: { limit?: number; everyMinutes?: number; now?: Date } = {},
): Promise<{ checked: number; changed: number; failed: number }> {
  const now = options.now ?? new Date();
  const tracked = (Object.keys(carrierCapabilities) as CarrierCode[]).filter(
    (code) => carrierCapabilities[code].tracking,
  );
  const due = await db
    .select({ id: s.shipments.id })
    .from(s.shipments)
    .where(
      and(
        eq(s.shipments.environment, mode),
        inArray(s.shipments.carrierCode, tracked),
        notInArray(s.shipments.status, [...finalStatuses, "pending"]),
        sql`${s.shipments.trackingNumber} IS NOT NULL`,
        or(
          isNull(s.shipments.lastTrackedAt),
          lt(
            s.shipments.lastTrackedAt,
            new Date(now.getTime() - (options.everyMinutes ?? 120) * 60_000),
          ),
        ),
      ),
    )
    .orderBy(sql`${s.shipments.lastTrackedAt} ASC NULLS FIRST`)
    .limit(options.limit ?? 25);
  let changed = 0;
  let failed = 0;
  for (const { id } of due) {
    try {
      const result = await refreshTracking(db, resolve, id, "poll", notify);
      if (result?.changed) changed += 1;
    } catch (error) {
      if (!(error instanceof CarrierError)) throw error;
      failed += 1;
    }
  }
  return { checked: due.length, changed, failed };
}

/**
 * A carrier's push. It is checked (FedEx: signature), stored once by its id, and taken only as a
 * reason to ask the carrier's tracking API, so a forged or replayed push changes nothing.
 */
export async function handleCarrierWebhook(
  db: Database,
  code: CarrierCode,
  mode: ProviderEnvironment,
  request: CarrierWebhookRequest,
  resolve: CarrierResolver,
  notify: ShippingNotifier = quiet,
): Promise<{ status: number; body: string }> {
  const adapter = resolve(code);
  if (!adapter?.parseWebhook) return { status: 404, body: "not configured" };
  const nudge = adapter.parseWebhook(request);
  if (!nudge.ok) return { status: nudge.status, body: nudge.reason };
  const [event] = await db
    .insert(s.webhookEvents)
    .values({
      provider: code,
      environment: mode,
      eventId: nudge.eventId,
      eventType: nudge.type.slice(0, 60),
      signatureValid: code === "fedex",
      payload: { trackingNumbers: nudge.trackingNumbers },
      payloadSha256: createHash("sha256").update(request.rawBody).digest("hex"),
    })
    .onConflictDoNothing()
    .returning({ id: s.webhookEvents.id });
  if (!event) return { status: 200, body: "duplicate" };
  const shipments = await db
    .select({ id: s.shipments.id, lastTrackedAt: s.shipments.lastTrackedAt })
    .from(s.shipments)
    .where(
      and(
        eq(s.shipments.carrierCode, code),
        eq(s.shipments.environment, mode),
        inArray(s.shipments.trackingNumber, nudge.trackingNumbers),
        notInArray(s.shipments.status, [...finalStatuses]),
      ),
    );
  let failed = false;
  for (const shipment of shipments) {
    // A burst of pushes asks the carrier at most once every two minutes per parcel.
    if (
      shipment.lastTrackedAt &&
      Date.now() - shipment.lastTrackedAt.getTime() < 120_000
    )
      continue;
    try {
      await refreshTracking(
        db,
        resolve,
        shipment.id,
        "webhook",
        notify,
        event.id,
      );
    } catch (error) {
      if (!(error instanceof CarrierError)) throw error;
      failed = true;
    }
  }
  await db
    .update(s.webhookEvents)
    .set({
      status: failed ? "failed" : "processed",
      processedAt: sql`now()`,
      attempts: 1,
    })
    .where(eq(s.webhookEvents.id, event.id));
  return shipments.length === 0
    ? { status: 200, body: "unknown parcel" }
    : { status: 200, body: failed ? "noted" : "ok" };
}

// ---------------------------------------------------------------- the order follows its parcels

/**
 * Sets the order's fulfilment and status from its parcels: shipped once every piece is in a parcel
 * the carrier has, delivered once every such parcel has arrived. Cancelled, refunded or unpaid
 * orders are left as they are.
 */
export async function syncOrder(tx: Database, orderId: string): Promise<void> {
  const [order] = await tx
    .select()
    .from(s.orders)
    .where(eq(s.orders.id, orderId));
  if (!order) return;
  const items = await tx
    .select({ id: s.orderItems.id, quantity: s.orderItems.quantity })
    .from(s.orderItems)
    .where(eq(s.orderItems.orderId, orderId));
  const parcels = await tx
    .select({
      id: s.shipments.id,
      isReturn: s.shipments.isReturn,
      status: s.shipments.status,
      shippedAt: s.shipments.shippedAt,
      deliveredAt: s.shipments.deliveredAt,
    })
    .from(s.shipments)
    .where(eq(s.shipments.orderId, orderId));
  const lines = await tx
    .select({
      shipmentId: s.shipmentItems.shipmentId,
      orderItemId: s.shipmentItems.orderItemId,
      quantity: s.shipmentItems.quantity,
    })
    .from(s.shipmentItems)
    .innerJoin(s.shipments, eq(s.shipments.id, s.shipmentItems.shipmentId))
    .where(eq(s.shipments.orderId, orderId));

  const outbound = parcels.filter(
    (parcel) =>
      !parcel.isReturn && !["cancelled", "pending"].includes(parcel.status),
  );
  const returned = parcels.filter(
    (parcel) => parcel.isReturn && parcel.status === "delivered",
  );
  const count = (ids: Set<string>) => {
    const totals = new Map<string, number>();
    for (const line of lines)
      if (ids.has(line.shipmentId))
        totals.set(
          line.orderItemId,
          (totals.get(line.orderItemId) ?? 0) + line.quantity,
        );
    return totals;
  };
  const sent = count(new Set(outbound.map((parcel) => parcel.id)));
  const back = count(new Set(returned.map((parcel) => parcel.id)));
  const total = items.reduce((sum, item) => sum + item.quantity, 0);
  const sentTotal = items.reduce(
    (sum, item) => sum + Math.min(item.quantity, sent.get(item.id) ?? 0),
    0,
  );
  const backTotal = items.reduce(
    (sum, item) => sum + Math.min(item.quantity, back.get(item.id) ?? 0),
    0,
  );
  const allSent = total > 0 && sentTotal >= total;

  const fulfillmentStatus: OrderRow["fulfillmentStatus"] =
    backTotal > 0
      ? backTotal >= total
        ? "returned"
        : "partially_returned"
      : allSent
        ? "fulfilled"
        : sentTotal > 0
          ? "partially_fulfilled"
          : "unfulfilled";

  const moving: OrderRow["status"][] = [
    "paid",
    "processing",
    "ready_to_ship",
    "shipped",
    "delivered",
  ];
  let status = order.status;
  if (moving.includes(order.status)) {
    const arrived =
      allSent &&
      outbound.length > 0 &&
      outbound.every((parcel) => parcel.status === "delivered");
    if (arrived) status = "delivered";
    else if (allSent) status = "shipped";
    else if (sentTotal > 0) status = "processing";
    else if (["shipped", "delivered"].includes(order.status))
      status = "processing";
  }
  const lastDelivery = outbound
    .map((parcel) => parcel.deliveredAt)
    .filter((date): date is Date => date !== null)
    .sort((a, b) => b.getTime() - a.getTime())[0];
  await tx
    .update(s.orders)
    .set({
      fulfillmentStatus,
      status,
      shippedAt: allSent ? (order.shippedAt ?? new Date()) : null,
      deliveredAt:
        status === "delivered"
          ? (order.deliveredAt ?? lastDelivery ?? new Date())
          : null,
      updatedAt: sql`now()`,
    })
    .where(eq(s.orders.id, orderId));
}

// ---------------------------------------------------------------- reading for pages

export type ShipmentView = ShipmentRow & {
  events: Array<typeof s.shipmentEvents.$inferSelect>;
};

/** An order's parcels with their history, newest event first. Cancelled parcels are left out. */
export async function orderShipments(
  db: Database,
  orderId: string,
): Promise<ShipmentView[]> {
  const parcels = await db
    .select()
    .from(s.shipments)
    .where(
      and(
        eq(s.shipments.orderId, orderId),
        sql`${s.shipments.status} <> 'cancelled'`,
      ),
    )
    .orderBy(asc(s.shipments.createdAt));
  if (parcels.length === 0) return [];
  const events = await db
    .select()
    .from(s.shipmentEvents)
    .where(
      inArray(
        s.shipmentEvents.shipmentId,
        parcels.map((parcel) => parcel.id),
      ),
    )
    .orderBy(desc(s.shipmentEvents.occurredAt));
  return parcels.map((parcel) => ({
    ...parcel,
    events: events.filter((event) => event.shipmentId === parcel.id),
  }));
}
