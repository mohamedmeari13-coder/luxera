import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectPglite, type Connection } from "@/db/connect";
import * as s from "@/db/schema";
import { seedDemoCatalog } from "@/db/seed/demo";
import { seedDemoShipping } from "@/db/seed/demo-shipping";
import { seedReferenceData } from "@/db/seed/reference";
import * as bag from "@/lib/bag/core";
import { deliveryOptions, type DeliveryPricer } from "@/lib/checkout/core";
import { canView, loadOrder, placeOrder } from "@/lib/orders/core";
import { beginPayment, settle, type Resolver } from "@/lib/payments/core";
import type { PaymentAdapter } from "@/lib/payments/types";
import { trackingLink, type CarrierCode } from "@/lib/shipping/capabilities";
import {
  ShippingRefused,
  cancelShipment,
  createShipment,
  handleCarrierWebhook,
  nextShipDate,
  orderShipments,
  parcelFor,
  priceCarrierMethods,
  purgeExpiredQuotes,
  recordShipment,
  refreshTracking,
  saveBox,
  saveOrigin,
  statusFromEvents,
  trackOpenShipments,
  type CarrierResolver,
  type ShippingNotice,
} from "@/lib/shipping/core";
import { onShipmentNotice } from "@/lib/shipping/service";
import {
  CarrierError,
  type CarrierAdapter,
  type CarrierQuote,
  type CreatedShipment,
  type ShipmentInput,
  type TrackingResult,
} from "@/lib/shipping/types";
import { noTax } from "./support/tax";

/*
 * The shipping engine on a real (in-memory) database, with stand-in carriers. A stand-in says what
 * the test tells it to, the way the carrier's API would; it is never used outside these tests.
 */

let connection: Connection;
let db: Connection["db"];

const store = {
  name: "LUXÉRA",
  company: "LUXÉRA Ltd",
  phone: "+97231234567",
  email: "ship@luxera.test",
  line1: "Dizengoff 100",
  city: "Tel Aviv",
  postalCode: "6433222",
  countryCode: "IL",
};
const box = { lengthMm: 200, widthMm: 150, heightMm: 80, weightGrams: 250 };

beforeAll(async () => {
  connection = connectPglite();
  await connection.migrate();
  await seedReferenceData(connection.db);
  await seedDemoCatalog(connection.db);
  await seedDemoShipping(connection.db);
  db = connection.db;
  // The owner's exchange rates (base ILS): 1 ILS = 0.25 EUR.
  await db.insert(s.exchangeRates).values({
    baseCurrency: "ILS",
    quoteCurrency: "EUR",
    rate: "0.25",
    validFrom: new Date(Date.now() - 3600_000),
  });
  await saveOrigin(db, store);
  await saveBox(db, box);
  // Customs needs a country of origin: the owner gives it per piece.
  await db
    .update(s.products)
    .set({ countryOfOrigin: "IL" })
    .where(sql`true`);
});

afterAll(async () => {
  await connection.close();
});

// ---------- stand-ins

/** Tracking numbers are unique per carrier, as a real carrier's are. */
let issued = 1;

function fakeCarrier(code: CarrierCode = "ups") {
  const state = {
    quotes: [] as CarrierQuote[],
    quoteError: null as CarrierError | null,
    quoteCalls: 0,
    booked: [] as ShipmentInput[],
    bookError: null as CarrierError | null,
    cancelled: [] as string[],
    tracking: new Map<string, TrackingResult>(),
    trackCalls: 0,
    subscribed: [] as string[],
  };
  const adapter: CarrierAdapter = {
    code,
    mode: "test",
    async quote() {
      state.quoteCalls++;
      if (state.quoteError) throw state.quoteError;
      return state.quotes;
    },
    async createShipment(input): Promise<CreatedShipment> {
      if (state.bookError) throw state.bookError;
      state.booked.push(input);
      const number = `1ZTEST${String(issued++).padStart(6, "0")}`;
      return {
        trackingNumber: number,
        carrierShipmentId: number,
        documents: [
          {
            kind: "label",
            contentType: "image/gif",
            data: Buffer.from("GIF89a label"),
          },
        ],
        estimateFrom: "2026-12-17",
        estimateTo: "2026-12-17",
      };
    },
    async cancelShipment({ trackingNumber }) {
      state.cancelled.push(trackingNumber);
    },
    async track(number) {
      state.trackCalls++;
      return (
        state.tracking.get(number) ?? {
          found: false,
          events: [],
          estimateFrom: null,
          estimateTo: null,
        }
      );
    },
    async subscribe(number) {
      state.subscribed.push(number);
    },
    parseWebhook({ rawBody }) {
      const body = JSON.parse(rawBody) as { id?: string; numbers?: string[] };
      if (!body.id || !body.numbers)
        return { ok: false, status: 400, reason: "not a push" };
      return {
        ok: true,
        eventId: body.id,
        trackingNumbers: body.numbers,
        type: "test",
      };
    },
  };
  const resolve: CarrierResolver = (asked) => (asked === code ? adapter : null);
  return { state, adapter, resolve };
}

function fakeProvider(): Resolver {
  const adapter: PaymentAdapter = {
    code: "stripe",
    async start(input) {
      return {
        kind: "redirect",
        url: `https://provider.test/pay/${input.paymentId}`,
        providerPaymentId: `sess_${input.paymentId}`,
      };
    },
    async lookup() {
      return { status: "pending" };
    },
    async parseWebhook() {
      throw new Error("not used");
    },
    async refund() {
      throw new Error("not used");
    },
  };
  return (code) => (code === "stripe" ? adapter : null);
}

function recorder() {
  const notices: ShippingNotice[] = [];
  return { notices, notify: async (n: ShippingNotice) => void notices.push(n) };
}

// ---------- helpers

const berlin = {
  fullName: "Anna Schmidt",
  line1: "Unter den Linden 5",
  city: "Berlin",
  postalCode: "10117",
  countryCode: "DE",
  phone: "+4930123456",
};
const telAviv = {
  fullName: "Dana Levi",
  line1: "Rothschild 1",
  city: "Tel Aviv",
  countryCode: "IL",
  phone: "+972501234567",
};

async function variantId(sku: string) {
  const [row] = await db
    .select({ id: s.productVariants.id })
    .from(s.productVariants)
    .where(eq(s.productVariants.sku, sku));
  if (!row) throw new Error(`no variant ${sku}`);
  return row.id;
}

async function bagOf(sku: string, currency: "ILS" | "EUR", quantity = 1) {
  const piece = await variantId(sku);
  await db
    .update(s.inventory)
    .set({ onHand: 20, reserved: 0 })
    .where(eq(s.inventory.variantId, piece));
  const bagId = await bag.createBag(
    db,
    { userId: null, tokenHash: `t-${Math.random()}` },
    "en",
    currency,
  );
  await bag.addToBag(db, bagId, piece, quantity);
  return { piece, bagId, view: await bag.viewBag(db, bagId, "en", currency) };
}

function pricerFor(resolve: CarrierResolver, enabled: CarrierCode[]) {
  const pricer: DeliveryPricer = (input) =>
    priceCarrierMethods(db, { ...input, mode: "test", resolve, enabled });
  return pricer;
}

const upsQuote = (amountMinor = 35500): CarrierQuote => ({
  service: "65",
  serviceName: "UPS Worldwide Saver",
  amountMinor,
  currency: "ILS",
  estimateFrom: "2026-12-17",
  estimateTo: "2026-12-18",
  transitDays: 3,
});

/** A paid order. Abroad it is sent by the UPS method; at home by the store's standard rate. */
async function paidOrder(
  sku: string,
  where: "abroad" | "home",
  carrier = fakeCarrier(),
) {
  const currency = where === "abroad" ? "EUR" : "ILS";
  const address = where === "abroad" ? berlin : telAviv;
  const { bagId, view } = await bagOf(sku, currency);
  carrier.state.quotes = [upsQuote()];
  const { options } = await deliveryOptions(
    db,
    address,
    view,
    "en",
    pricerFor(carrier.resolve, ["ups"]),
  );
  const method =
    where === "abroad"
      ? options.find((option) => option.carrierCode === "ups")!
      : options[0]!;
  const placed = await placeOrder(db, {
    cartId: bagId,
    view,
    email: "customer@example.com",
    address,
    method,
    userId: null,
    locale: "en",
    tax: noTax(view),
    incoterm: null,
  });
  const resolver = fakeProvider();
  const started = await beginPayment(
    db,
    {
      orderId: placed.orderId,
      provider: "stripe",
      mode: "test",
      locale: "en",
      baseUrl: "https://shop.test",
      accessToken: placed.accessToken,
      maxInstallments: 1,
      deliveryLabel: method.name,
    },
    resolver,
  );
  await settle(
    db,
    started.paymentId,
    { status: "captured", amountMinor: placed.totalMinor, currency },
    "webhook",
  );
  return { ...placed, method, carrier };
}

const orderRow = async (id: string) =>
  (await db.select().from(s.orders).where(eq(s.orders.id, id)))[0]!;
const parcelRow = async (id: string) =>
  (await db.select().from(s.shipments).where(eq(s.shipments.id, id)))[0]!;
const actor = { label: "test" };

function found(
  events: Array<
    [
      status: TrackingResult["events"][number]["status"],
      code: string,
      at: string,
    ]
  >,
): TrackingResult {
  return {
    found: true,
    events: events.map(([status, code, at]) => ({
      status,
      code,
      description: `Carrier says ${code}`,
      location: "BERLIN, DE",
      occurredAt: new Date(at),
    })),
    estimateFrom: "2026-12-18",
    estimateTo: "2026-12-18",
  };
}

// ---------- parcels and dates

describe("parcels and dates", () => {
  it("weighs the usual box with its pieces, and guesses nothing when a weight is missing", () => {
    const line = {
      sku: "A",
      title: "Ring",
      quantity: 2,
      unitMinor: 100,
      weightGrams: 6,
      hsCode: "711319",
      originCountry: "IL",
    };
    expect(parcelFor([line], box)).toEqual({ ...box, weightGrams: 262 });
    expect(parcelFor([line, { ...line, weightGrams: null }], box)).toBeNull();
  });

  it("ships on the next working day, skipping Friday and Saturday", () => {
    expect(nextShipDate(new Date("2026-12-10T12:00:00Z"))).toBe("2026-12-13");
    expect(nextShipDate(new Date("2026-12-13T12:00:00Z"))).toBe("2026-12-14");
  });

  it("refuses an incomplete store address or box", async () => {
    await expect(
      saveOrigin(db, { ...store, phone: "03-1234567" }),
    ).rejects.toThrow(/international form/);
    await expect(saveBox(db, { ...box, weightGrams: 0 })).rejects.toThrow(
      ShippingRefused,
    );
  });

  it("keeps an arrival when a stray scan comes after it", () => {
    const at = (iso: string) => new Date(iso);
    expect(
      statusFromEvents("in_transit", [
        { status: "delivered", occurredAt: at("2026-12-17T10:00:00Z") },
        { status: "in_transit", occurredAt: at("2026-12-17T11:00:00Z") },
      ]),
    ).toBe("delivered");
    expect(
      statusFromEvents("in_transit", [
        { status: "out_for_delivery", occurredAt: at("2026-12-17T08:00:00Z") },
        { status: "in_transit", occurredAt: at("2026-12-16T08:00:00Z") },
      ]),
    ).toBe("out_for_delivery");
    expect(
      statusFromEvents("cancelled", [
        { status: "delivered", occurredAt: at("2026-12-17T10:00:00Z") },
      ]),
    ).toBe("cancelled");
  });
});

// ---------- live rates at checkout

describe("carrier prices at checkout", () => {
  it("shows the carrier's own price for the parcel, in the bag's currency, and keeps it", async () => {
    const ups = fakeCarrier();
    ups.state.quotes = [upsQuote(35500)];
    const { view } = await bagOf("LX-RG-001-SILVER-54", "EUR");
    const pricer = pricerFor(ups.resolve, ["ups"]);
    const first = await deliveryOptions(db, berlin, view, "en", pricer);
    const carrier = first.options.filter((o) => o.source === "carrier");
    // Only UPS answers: DHL Express and FedEx are not connected, so their methods are not shown.
    expect(carrier).toHaveLength(1);
    expect(carrier[0]).toMatchObject({
      carrierCode: "ups",
      carrierName: "UPS",
      service: "65",
      currency: "EUR",
      // 355.00 ILS × 0.25 = 88.75 EUR
      priceMinor: 8875,
      estimateFrom: "2026-12-17",
      estimateTo: "2026-12-18",
      minDays: null,
    });
    expect(first.options.some((o) => o.source === "store")).toBe(true);
    const [quote] = await db
      .select()
      .from(s.shippingQuotes)
      .where(eq(s.shippingQuotes.id, carrier[0]!.quoteId!));
    expect(quote).toMatchObject({
      carrierAmountMinor: 35500,
      carrierCurrency: "ILS",
      amountMinor: 8875,
      currencyCode: "EUR",
      environment: "test",
    });
    // Asked again: the kept quote is used, the carrier is not called twice.
    const again = await deliveryOptions(db, berlin, view, "en", pricer);
    expect(ups.state.quoteCalls).toBe(1);
    expect(again.options.find((o) => o.source === "carrier")!.quoteId).toBe(
      carrier[0]!.quoteId,
    );
  });

  it("shows no carrier price without a full address, with the carrier off, or when it fails", async () => {
    const ups = fakeCarrier();
    ups.state.quotes = [upsQuote(41000)];
    const { view } = await bagOf("LX-RG-002-STAINL-GOLD-52", "EUR");
    const carrierOnly = (o: { source: string }) => o.source === "carrier";
    const countryOnly = await deliveryOptions(
      db,
      { countryCode: "DE" },
      view,
      "en",
      pricerFor(ups.resolve, ["ups"]),
    );
    expect(countryOnly.options.filter(carrierOnly)).toHaveLength(0);
    const off = await deliveryOptions(
      db,
      berlin,
      view,
      "en",
      pricerFor(ups.resolve, []),
    );
    expect(off.options.filter(carrierOnly)).toHaveLength(0);
    expect(ups.state.quoteCalls).toBe(0);

    ups.state.quoteError = new CarrierError("UPS did not answer", true);
    const elsewhere = { ...berlin, city: "Munich", postalCode: "80331" };
    const failed = await deliveryOptions(
      db,
      elsewhere,
      view,
      "en",
      pricerFor(ups.resolve, ["ups"]),
    );
    expect(failed.options.filter(carrierOnly)).toHaveLength(0);
    // The store's own rate is still offered, and the carrier rests before it is asked again.
    expect(failed.options.some((o) => o.source === "store")).toBe(true);
    await deliveryOptions(
      db,
      elsewhere,
      view,
      "en",
      pricerFor(ups.resolve, ["ups"]),
    );
    expect(ups.state.quoteCalls).toBe(1);
  });

  it("shows no carrier price it cannot convert, or for a piece with no weight", async () => {
    const ups = fakeCarrier();
    ups.state.quotes = [{ ...upsQuote(), currency: "GBP" }];
    const { view, piece } = await bagOf("LX-RG-003-GOLD14-52", "EUR");
    const hamburg = { ...berlin, city: "Hamburg", postalCode: "20095" };
    const noRate = await deliveryOptions(
      db,
      hamburg,
      view,
      "en",
      pricerFor(ups.resolve, ["ups"]),
    );
    expect(noRate.options.some((o) => o.source === "carrier")).toBe(false);

    ups.state.quotes = [upsQuote()];
    const [variant] = await db
      .select()
      .from(s.productVariants)
      .where(eq(s.productVariants.id, piece));
    const [product] = await db
      .select({ weightGrams: s.products.weightGrams })
      .from(s.products)
      .where(eq(s.products.id, variant!.productId));
    await db
      .update(s.productVariants)
      .set({ weightGrams: null })
      .where(eq(s.productVariants.id, piece));
    await db
      .update(s.products)
      .set({ weightGrams: null })
      .where(eq(s.products.id, variant!.productId));
    const cologne = { ...berlin, city: "Cologne", postalCode: "50667" };
    const unweighed = await deliveryOptions(
      db,
      cologne,
      view,
      "en",
      pricerFor(ups.resolve, ["ups"]),
    );
    expect(unweighed.options.some((o) => o.source === "carrier")).toBe(false);
    await db
      .update(s.productVariants)
      .set({ weightGrams: variant!.weightGrams })
      .where(eq(s.productVariants.id, piece));
    await db
      .update(s.products)
      .set({ weightGrams: product!.weightGrams })
      .where(eq(s.products.id, variant!.productId));
  });

  it("shows no quote close to running out, and clears old ones", async () => {
    const ups = fakeCarrier();
    ups.state.quotes = [upsQuote(36000)];
    const { view } = await bagOf("LX-RG-001-SILVER-54", "EUR", 2);
    const bonn = { ...berlin, city: "Bonn", postalCode: "53111" };
    const pricer = pricerFor(ups.resolve, ["ups"]);
    const first = await deliveryOptions(db, bonn, view, "en", pricer);
    const quoteId = first.options.find((o) => o.source === "carrier")!.quoteId!;
    // 27 minutes later only 3 are left: a new quote is asked for.
    await db
      .update(s.shippingQuotes)
      .set({ expiresAt: new Date(Date.now() + 3 * 60_000) })
      .where(eq(s.shippingQuotes.id, quoteId));
    const later = await deliveryOptions(db, bonn, view, "en", pricer);
    expect(ups.state.quoteCalls).toBe(2);
    expect(later.options.find((o) => o.source === "carrier")!.quoteId).not.toBe(
      quoteId,
    );
    await db
      .update(s.shippingQuotes)
      .set({ expiresAt: new Date(Date.now() - 2 * 24 * 3600_000) })
      .where(eq(s.shippingQuotes.id, quoteId));
    expect(await purgeExpiredQuotes(db)).toBeGreaterThanOrEqual(1);
  });

  it("puts the carrier, service and quote in the order", async () => {
    const order = await paidOrder("LX-RG-002-STAINL-GOLD-52", "abroad");
    const row = await orderRow(order.orderId);
    expect(row.shippingMethod).toMatchObject({
      carrierCode: "ups",
      service: "65",
      rateSource: "carrier",
      quoteId: order.method.quoteId,
      estimateFrom: "2026-12-17",
    });
    expect(row.shippingMinor).toBe(8875);
  });
});

// ---------- shipments

describe("shipping an order", () => {
  it("never ships an unpaid order, in code or in the database", async () => {
    const ups = fakeCarrier();
    const { bagId, view } = await bagOf("LX-RG-001-SILVER-54", "ILS");
    const { options } = await deliveryOptions(db, telAviv, view, "en");
    const placed = await placeOrder(db, {
      cartId: bagId,
      view,
      email: "customer@example.com",
      address: telAviv,
      method: options[0]!,
      userId: null,
      locale: "en",
      tax: noTax(view),
      incoterm: null,
    });
    await expect(
      createShipment(db, ups.resolve, {
        orderId: placed.orderId,
        carrierCode: "ups",
        service: "65",
        mode: "test",
        actor,
      }),
    ).rejects.toThrow(/only paid orders are shipped/);
    await expect(
      recordShipment(db, {
        orderId: placed.orderId,
        carrierCode: "hfd",
        trackingNumber: "HFD123456",
        mode: "test",
        actor,
      }),
    ).rejects.toThrow(/only paid orders are shipped/);
    await expect(
      db.insert(s.shipments).values({
        orderId: placed.orderId,
        carrierCode: "hfd",
        environment: "test",
        status: "registered",
      }),
    ).rejects.toThrow();
    expect(ups.state.booked).toHaveLength(0);
  });

  it("books a paid order with the carrier, keeps the label and tells the customer once", async () => {
    const order = await paidOrder("LX-RG-003-GOLD14-52", "abroad");
    const ups = order.carrier;
    const { notices, notify } = recorder();
    const booked = await createShipment(
      db,
      ups.resolve,
      { orderId: order.orderId, carrierCode: "ups", mode: "test", actor },
      notify,
    );
    // What the carrier was asked: the service the customer chose, from the store to the customer.
    const sent = ups.state.booked[0]!;
    expect(sent).toMatchObject({
      service: "65",
      reference: order.number,
      direction: "outbound",
      currency: "EUR",
      shipper: { city: "Tel Aviv", countryCode: "IL" },
      receiver: { name: "Anna Schmidt", city: "Berlin", phone: "+4930123456" },
    });
    expect(sent.commodities[0]).toMatchObject({
      quantity: 1,
      originCountry: "IL",
    });
    expect(sent.commodities[0]!.hsCode).toBeTruthy();
    expect(sent.parcel.weightGrams).toBeGreaterThan(box.weightGrams);

    expect(booked.trackingNumber).toMatch(/^1ZTEST/);
    expect(booked.documents).toMatchObject([
      { kind: "label", contentType: "image/gif" },
    ]);
    const parcel = await parcelRow(booked.shipmentId);
    expect(parcel).toMatchObject({
      status: "registered",
      bookedVia: "api",
      trackingNumber: booked.trackingNumber,
      carrierEstimateFrom: "2026-12-17",
    });
    const [label] = await db
      .select()
      .from(s.shipmentDocuments)
      .where(eq(s.shipmentDocuments.shipmentId, booked.shipmentId));
    expect(label!.data.toString()).toBe("GIF89a label");
    expect(await orderRow(order.orderId)).toMatchObject({
      status: "shipped",
      fulfillmentStatus: "fulfilled",
    });
    expect((await orderRow(order.orderId)).shippedAt).not.toBeNull();
    expect(notices).toEqual([
      { kind: "shipped", shipmentId: booked.shipmentId },
    ]);
    expect(ups.state.subscribed).toEqual([booked.trackingNumber]);

    await expect(
      createShipment(db, ups.resolve, {
        orderId: order.orderId,
        carrierCode: "ups",
        mode: "test",
        actor,
      }),
    ).rejects.toThrow(/already in a parcel/);
  });

  it("leaves no parcel behind when the carrier refuses", async () => {
    const order = await paidOrder("LX-RG-001-SILVER-54", "abroad");
    order.carrier.state.bookError = new CarrierError(
      "Invalid postal code",
      false,
    );
    await expect(
      createShipment(db, order.carrier.resolve, {
        orderId: order.orderId,
        carrierCode: "ups",
        mode: "test",
        actor,
      }),
    ).rejects.toThrow(/Invalid postal code/);
    expect(
      await db.$count(s.shipments, eq(s.shipments.orderId, order.orderId)),
    ).toBe(0);
    expect((await orderRow(order.orderId)).status).toBe("paid");
  });

  it("will not send abroad without customs details", async () => {
    const order = await paidOrder("LX-RG-002-STAINL-GOLD-52", "abroad");
    await db
      .update(s.orderItems)
      .set({ hsCode: null })
      .where(eq(s.orderItems.orderId, order.orderId));
    await expect(
      createShipment(db, order.carrier.resolve, {
        orderId: order.orderId,
        carrierCode: "ups",
        mode: "test",
        actor,
      }),
    ).rejects.toThrow(/Customs needs/);
    expect(order.carrier.state.booked).toHaveLength(0);
  });

  it("refuses what a carrier cannot do from the store", async () => {
    const order = await paidOrder("LX-RG-001-SILVER-54", "home");
    const hfd = fakeCarrier("hfd");
    await expect(
      createShipment(db, hfd.resolve, {
        orderId: order.orderId,
        carrierCode: "hfd",
        service: "x",
        mode: "test",
        actor,
      }),
    ).rejects.toThrow(/own system/);
    const dhl = fakeCarrier("dhl_express");
    await expect(
      createShipment(db, dhl.resolve, {
        orderId: order.orderId,
        carrierCode: "dhl_express",
        service: "P",
        direction: "return",
        mode: "test",
        actor,
      }),
    ).rejects.toThrow(/not made from the store/);
    const none: CarrierResolver = () => null;
    await expect(
      createShipment(db, none, {
        orderId: order.orderId,
        carrierCode: "fedex",
        service: "FEDEX_INTERNATIONAL_PRIORITY",
        mode: "test",
        actor,
      }),
    ).rejects.toThrow(/no keys/);
  });
});

describe("parcels booked in the carrier's own system", () => {
  it("records the tracking number, ships the order and links the customer to the carrier", async () => {
    const order = await paidOrder("LX-RG-002-STAINL-GOLD-52", "home");
    const { notices, notify } = recorder();
    await expect(
      recordShipment(db, {
        orderId: order.orderId,
        carrierCode: "hfd",
        trackingNumber: "12",
        mode: "test",
        actor,
      }),
    ).rejects.toThrow(/6 to 40/);
    const { shipmentId } = await recordShipment(
      db,
      {
        orderId: order.orderId,
        carrierCode: "hfd",
        trackingNumber: " hfd-778899 ",
        mode: "test",
        actor,
      },
      notify,
    );
    expect(await parcelRow(shipmentId)).toMatchObject({
      bookedVia: "manual",
      status: "registered",
      trackingNumber: "HFD-778899",
    });
    expect((await orderRow(order.orderId)).status).toBe("shipped");
    expect(notices).toHaveLength(1);
    // HFD publishes no tracking API: nobody asks it, and its link is its own site.
    expect(
      await refreshTracking(
        db,
        fakeCarrier("hfd").resolve,
        shipmentId,
        "manual",
      ),
    ).toBeNull();
    expect(trackingLink("hfd", "HFD-778899")).toEqual({
      url: "https://www.hfd.co.il/",
      direct: false,
    });
    await expect(
      recordShipment(db, {
        orderId: order.orderId,
        carrierCode: "hfd",
        trackingNumber: "HFD-778899",
        mode: "test",
        actor,
      }),
    ).rejects.toThrow(/already recorded/);
  });
});

// ---------- tracking

describe("tracking", () => {
  it("stores each carrier event once, moves the order along and tells the customer it arrived once", async () => {
    const order = await paidOrder("LX-RG-001-SILVER-54", "abroad");
    const ups = order.carrier;
    const booked = await createShipment(db, ups.resolve, {
      orderId: order.orderId,
      carrierCode: "ups",
      mode: "test",
      actor,
    });
    // The label is made before the carrier's first scan, whatever day the tests run on.
    await db
      .update(s.shipmentEvents)
      .set({ occurredAt: new Date("2026-12-14T12:00:00Z") })
      .where(
        and(
          eq(s.shipmentEvents.shipmentId, booked.shipmentId),
          eq(s.shipmentEvents.carrierStatusCode, "LABEL"),
        ),
      );
    const { notices, notify } = recorder();
    const number = booked.trackingNumber;
    ups.state.tracking.set(
      number,
      found([
        ["in_transit", "DP", "2026-12-15T08:00:00Z"],
        ["in_transit", "AR", "2026-12-16T06:00:00Z"],
      ]),
    );
    expect(
      await refreshTracking(db, ups.resolve, booked.shipmentId, "poll", notify),
    ).toEqual({
      status: "in_transit",
      changed: true,
    });
    // The same answer again adds nothing.
    await refreshTracking(db, ups.resolve, booked.shipmentId, "poll", notify);
    const carrierEvents = () =>
      db.$count(
        s.shipmentEvents,
        and(
          eq(s.shipmentEvents.shipmentId, booked.shipmentId),
          sql`${s.shipmentEvents.source} <> 'manual'`,
        ),
      );
    expect(await carrierEvents()).toBe(2);
    expect((await parcelRow(booked.shipmentId)).carrierEstimateTo).toBe(
      "2026-12-18",
    );

    ups.state.tracking.set(
      number,
      found([
        ["in_transit", "DP", "2026-12-15T08:00:00Z"],
        ["in_transit", "AR", "2026-12-16T06:00:00Z"],
        ["delivered", "FS", "2026-12-17T09:30:00Z"],
        ["out_for_delivery", "OT", "2026-12-17T06:15:00Z"],
      ]),
    );
    await refreshTracking(db, ups.resolve, booked.shipmentId, "poll", notify);
    await refreshTracking(db, ups.resolve, booked.shipmentId, "poll", notify);
    expect(await carrierEvents()).toBe(4);
    const parcel = await parcelRow(booked.shipmentId);
    expect(parcel.status).toBe("delivered");
    expect(parcel.deliveredAt!.toISOString()).toBe("2026-12-17T09:30:00.000Z");
    expect(await orderRow(order.orderId)).toMatchObject({
      status: "delivered",
      fulfillmentStatus: "fulfilled",
    });
    expect(notices).toEqual([
      { kind: "delivered", shipmentId: booked.shipmentId },
    ]);

    // What the order page reads: the label entry, then the carrier's history, newest first.
    const [view] = await orderShipments(db, order.orderId);
    expect(view!.events.map((e) => e.carrierStatusCode).slice(0, 4)).toEqual([
      "FS",
      "OT",
      "AR",
      "DP",
    ]);
  });

  it("asks carriers only about parcels on their way, and not too often", async () => {
    const order = await paidOrder("LX-RG-002-STAINL-GOLD-52", "abroad");
    const ups = order.carrier;
    const booked = await createShipment(db, ups.resolve, {
      orderId: order.orderId,
      carrierCode: "ups",
      mode: "test",
      actor,
    });
    ups.state.tracking.set(
      booked.trackingNumber,
      found([["in_transit", "DP", "2026-12-15T08:00:00Z"]]),
    );
    const first = await trackOpenShipments(db, ups.resolve, "test");
    expect(first.changed).toBeGreaterThanOrEqual(1);
    const asked = ups.state.trackCalls;
    // Asked again right away: nothing is due.
    await trackOpenShipments(db, ups.resolve, "test");
    expect(ups.state.trackCalls).toBe(asked);
    // Live parcels are never asked about by a test-mode server.
    expect((await trackOpenShipments(db, ups.resolve, "live")).checked).toBe(0);

    // A carrier that cannot be reached is counted, not fatal.
    await db
      .update(s.shipments)
      .set({ lastTrackedAt: null })
      .where(eq(s.shipments.id, booked.shipmentId));
    ups.adapter.track = async () => {
      throw new CarrierError("UPS is down", true);
    };
    const down = await trackOpenShipments(db, ups.resolve, "test");
    expect(down.failed).toBeGreaterThanOrEqual(1);
  });
});

describe("carrier pushes", () => {
  it("are stored once and only make the store ask the carrier", async () => {
    const order = await paidOrder("LX-RG-003-GOLD14-52", "abroad");
    const ups = order.carrier;
    const booked = await createShipment(db, ups.resolve, {
      orderId: order.orderId,
      carrierCode: "ups",
      mode: "test",
      actor,
    });
    // The push claims delivery; the carrier's tracking API says it is only on its way.
    ups.state.tracking.set(
      booked.trackingNumber,
      found([["in_transit", "DP", "2026-12-15T08:00:00Z"]]),
    );
    const push = (body: unknown) =>
      handleCarrierWebhook(
        db,
        "ups",
        "test",
        { headers: new Headers(), rawBody: JSON.stringify(body) },
        ups.resolve,
      );
    const message = {
      id: `push-${booked.trackingNumber}`,
      numbers: [booked.trackingNumber],
      status: "delivered",
    };
    expect(await push(message)).toEqual({ status: 200, body: "ok" });
    expect((await parcelRow(booked.shipmentId)).status).toBe("in_transit");
    expect(ups.state.trackCalls).toBe(1);
    expect(await push(message)).toEqual({ status: 200, body: "duplicate" });
    expect(ups.state.trackCalls).toBe(1);
    // A burst of pushes asks the carrier at most every two minutes.
    expect(await push({ ...message, id: `${message.id}-2` })).toEqual({
      status: 200,
      body: "ok",
    });
    expect(ups.state.trackCalls).toBe(1);
    expect(await push({ id: "push-unknown", numbers: ["1ZNOTOURS"] })).toEqual({
      status: 200,
      body: "unknown parcel",
    });
    expect(await push({ nonsense: true })).toEqual({
      status: 400,
      body: "not a push",
    });
    const none: CarrierResolver = () => null;
    expect(
      await handleCarrierWebhook(
        db,
        "fedex",
        "test",
        { headers: new Headers(), rawBody: "{}" },
        none,
      ),
    ).toEqual({ status: 404, body: "not configured" });
  });
});

// ---------- cancelling and returns

describe("cancelling and returns", () => {
  it("voids a label with the carrier and puts the order back in the queue", async () => {
    const order = await paidOrder("LX-RG-001-SILVER-54", "abroad");
    const ups = order.carrier;
    const booked = await createShipment(db, ups.resolve, {
      orderId: order.orderId,
      carrierCode: "ups",
      mode: "test",
      actor,
    });
    expect(
      await cancelShipment(db, ups.resolve, booked.shipmentId, actor),
    ).toEqual({
      voidedWithCarrier: true,
    });
    expect(ups.state.cancelled).toEqual([booked.trackingNumber]);
    expect((await parcelRow(booked.shipmentId)).status).toBe("cancelled");
    expect(await orderRow(order.orderId)).toMatchObject({
      status: "processing",
      fulfillmentStatus: "unfulfilled",
      shippedAt: null,
    });
    expect(await orderShipments(db, order.orderId)).toHaveLength(0);
    await expect(
      cancelShipment(db, ups.resolve, booked.shipmentId, actor),
    ).rejects.toThrow(/only be cancelled before/);
    // The order can be sent again.
    const again = await createShipment(db, ups.resolve, {
      orderId: order.orderId,
      carrierCode: "ups",
      mode: "test",
      actor,
    });
    expect((await orderRow(order.orderId)).status).toBe("shipped");
    // Once the carrier has it, it cannot be cancelled.
    ups.state.tracking.set(
      again.trackingNumber,
      found([["in_transit", "DP", "2026-12-15T08:00:00Z"]]),
    );
    await refreshTracking(db, ups.resolve, again.shipmentId, "poll");
    await expect(
      cancelShipment(db, ups.resolve, again.shipmentId, actor),
    ).rejects.toThrow(/in transit/);
  });

  it("cancels a DHL Express parcel in the store only (DHL has no void call)", async () => {
    const order = await paidOrder("LX-RG-002-STAINL-GOLD-52", "abroad");
    const dhl = fakeCarrier("dhl_express");
    delete dhl.adapter.cancelShipment;
    const booked = await createShipment(db, dhl.resolve, {
      orderId: order.orderId,
      carrierCode: "dhl_express",
      service: "P",
      mode: "test",
      actor,
    });
    expect(
      await cancelShipment(db, dhl.resolve, booked.shipmentId, actor),
    ).toEqual({
      voidedWithCarrier: false,
    });
  });

  it("books a return the customer sends to the store, and marks the order returned when it arrives", async () => {
    const order = await paidOrder("LX-RG-003-GOLD14-52", "abroad");
    const ups = order.carrier;
    await expect(
      createShipment(db, ups.resolve, {
        orderId: order.orderId,
        carrierCode: "ups",
        direction: "return",
        mode: "test",
        actor,
      }),
    ).rejects.toThrow(/No piece/);
    const sent = await createShipment(db, ups.resolve, {
      orderId: order.orderId,
      carrierCode: "ups",
      mode: "test",
      actor,
    });
    ups.state.tracking.set(
      sent.trackingNumber,
      found([["delivered", "FS", "2026-12-17T09:30:00Z"]]),
    );
    await refreshTracking(db, ups.resolve, sent.shipmentId, "poll");
    const { notices, notify } = recorder();
    const back = await createShipment(
      db,
      ups.resolve,
      {
        orderId: order.orderId,
        carrierCode: "ups",
        direction: "return",
        mode: "test",
        actor,
      },
      notify,
    );
    const asked = ups.state.booked.at(-1)!;
    expect(asked).toMatchObject({
      direction: "return",
      shipper: { name: "Anna Schmidt", city: "Berlin" },
      receiver: { city: "Tel Aviv" },
    });
    expect((await parcelRow(back.shipmentId)).isReturn).toBe(true);
    expect((await orderRow(order.orderId)).status).toBe("delivered");
    ups.state.tracking.set(
      back.trackingNumber,
      found([["delivered", "FS", "2026-12-22T11:00:00Z"]]),
    );
    await refreshTracking(db, ups.resolve, back.shipmentId, "poll", notify);
    expect((await orderRow(order.orderId)).fulfillmentStatus).toBe("returned");
    // The customer is not emailed about their own return.
    expect(notices).toHaveLength(0);
  });
});

// ---------- the customer's emails

describe("shipping emails", () => {
  it("sends one email per parcel and kind, whose link opens the order", async () => {
    const order = await paidOrder("LX-RG-001-SILVER-54", "home");
    const notify = onShipmentNotice(db);
    const { shipmentId } = await recordShipment(
      db,
      {
        orderId: order.orderId,
        carrierCode: "israel_post",
        trackingNumber: "RR123456789IL",
        mode: "test",
        actor,
      },
      notify,
    );
    await notify({ kind: "shipped", shipmentId });
    const mails = await db
      .select()
      .from(s.notifications)
      .where(eq(s.notifications.dedupeKey, `shipment:${shipmentId}:shipped`));
    expect(mails).toHaveLength(1);
    const payload = mails[0]!.payload as {
      subject: string;
      paragraphs: string[];
      action: { url: string };
    };
    expect(mails[0]!.template).toBe("orderShipped");
    expect(payload.subject).toContain(order.number);
    expect(payload.paragraphs.join(" ")).toContain("RR123456789IL");
    expect(payload.paragraphs.join(" ")).toContain("israelpost.co.il");
    const token = new URL(payload.action.url).searchParams.get("k")!;
    expect(token).toBeTruthy();
    const view = (await loadOrder(db, { id: order.orderId }))!;
    const nobody = { userId: null, accessToken: null, cartId: null };
    expect(canView(view, { ...nobody, accessToken: token })).toBe(true);
    expect(canView(view, { ...nobody, accessToken: "guess" })).toBe(false);
    // The order's first link still works too.
    expect(canView(view, { ...nobody, accessToken: order.accessToken })).toBe(
      true,
    );
  });
});
