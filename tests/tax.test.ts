import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectPglite, type Connection } from "@/db/connect";
import * as s from "@/db/schema";
import { seedDemoCatalog } from "@/db/seed/demo";
import { seedDemoShipping } from "@/db/seed/demo-shipping";
import { seedReferenceData } from "@/db/seed/reference";
import {
  CurrencyRefused,
  addManualRate,
  saveCurrency,
} from "@/lib/admin/currencies";
import {
  TaxRefused,
  deleteTaxRule,
  reportMonths,
  reviewTaxRule,
  saveBusiness,
  saveTaxRule,
  setInvoicing,
  setTaxRuleActive,
  taxReport,
  type TaxRuleInput,
} from "@/lib/admin/tax";
import { translationGaps } from "@/lib/admin/translations";
import * as bag from "@/lib/bag/core";
import { bagTax, deliveryOptions, quote } from "@/lib/checkout/core";
import {
  PageRefused,
  pageBlocks,
  publishedPage,
  publishedPages,
  savePage,
} from "@/lib/content/pages";
import {
  InvoicingRefused,
  customerDocuments,
  documentLang,
  issueCreditNote,
  issueInvoice,
  issueMissingDocuments,
  orderDocuments,
  settleUnknown,
} from "@/lib/invoicing/core";
import { morningKeys } from "@/lib/invoicing/keys";
import { documentBody, morningAdapter } from "@/lib/invoicing/morning";
import {
  InvoiceError,
  type DocumentInput,
  type InvoiceAdapter,
} from "@/lib/invoicing/types";
import { activeCurrencies } from "@/lib/money/active";
import {
  fetchBankOfIsrael,
  fetchRatesIfDue,
  parseBankOfIsrael,
  RATES_FEED_KEY,
} from "@/lib/money/rates-feed";
import { placeOrder } from "@/lib/orders/core";
import {
  beginPayment,
  handleWebhook,
  refundPayment,
  type Resolver,
} from "@/lib/payments/core";
import type { PaymentAdapter, Verdict } from "@/lib/payments/types";
import {
  computeTax,
  partLabel,
  rateLabel,
  ruleFor,
  storeDay,
  taxOn,
  type TaxInput,
  type TaxRuleRow,
} from "@/lib/tax/engine";
import { taxFor } from "@/lib/tax/service";
import { writeSetting } from "@/lib/tax/settings";

// ---------------------------------------------------------------- the tax engine (no database)

const rule = (over: Partial<TaxRuleRow> = {}): TaxRuleRow => ({
  id: over.id ?? "r-il",
  countryCode: "IL",
  marketCode: null,
  region: null,
  taxClass: "standard",
  rateBps: 1800,
  name: { en: "VAT", he: 'מע"מ' },
  scheme: "domestic",
  appliesToShipping: true,
  isActive: true,
  validFrom: "2025-01-01",
  validTo: null,
  ...over,
});

const input = (over: Partial<TaxInput> = {}): TaxInput => ({
  country: "IL",
  market: "IL",
  pricesIncludeTax: true,
  currency: "ILS",
  lines: [{ key: "a", amountMinor: 118000, taxClass: "standard" }],
  shippingMinor: 0,
  rules: [rule()],
  today: "2026-12-17",
  convert: () => null,
  ...over,
});

describe("tax engine", () => {
  it("works out tax inside a price, and on top of one", () => {
    expect(taxOn(118000, 1800, true)).toBe(18000);
    expect(taxOn(100000, 1800, false)).toBe(18000);
    expect(taxOn(1999, 1800, true)).toBe(305); // 304.9 rounds half up
    expect(taxOn(500, 0, true)).toBe(0);
    expect(taxOn(-500, 1800, true)).toBe(0);
  });

  it("charges nothing without a rule, and only adds tax when prices exclude it", () => {
    const none = computeTax(input({ rules: [] }));
    expect(none.taxMinor).toBe(0);
    expect(none.breakdown).toEqual([]);
    const inside = computeTax(input());
    expect(inside).toMatchObject({ taxMinor: 18000, addedMinor: 0 });
    const onTop = computeTax(
      input({
        pricesIncludeTax: false,
        lines: [{ key: "a", amountMinor: 100000, taxClass: "standard" }],
      }),
    );
    expect(onTop).toMatchObject({ taxMinor: 18000, addedMinor: 18000 });
    expect(onTop.breakdown).toEqual([
      expect.objectContaining({ ruleId: "r-il", amountMinor: 18000 }),
    ]);
  });

  it("uses a switched-on rule in its dates, the country's before the market's, the latest first", () => {
    const market = rule({
      id: "market",
      countryCode: null,
      marketCode: "EU",
      rateBps: 2000,
    });
    const at = (
      over: Partial<TaxRuleRow>[],
      country = "DE",
      today = "2026-12-17",
    ) =>
      ruleFor(
        over.map((o) => rule(o)),
        { country, market: "EU", taxClass: "standard", today },
      )?.id ?? null;
    expect(
      ruleFor([market], {
        country: "DE",
        market: "EU",
        taxClass: "standard",
        today: "2026-12-17",
      })?.id,
    ).toBe("market");
    expect(
      at([
        { id: "market", countryCode: null, marketCode: "EU" },
        { id: "de", countryCode: "DE" },
      ]),
    ).toBe("de");
    expect(at([{ id: "off", countryCode: "DE", isActive: false }])).toBeNull();
    expect(
      at([{ id: "later", countryCode: "DE", validFrom: "2027-01-01" }]),
    ).toBeNull();
    expect(
      at([{ id: "ended", countryCode: "DE", validTo: "2026-12-17" }]),
    ).toBeNull();
    expect(
      at([
        { id: "old", countryCode: "DE", validFrom: "2020-01-01" },
        { id: "new", countryCode: "DE", validFrom: "2026-07-01" },
      ]),
    ).toBe("new");
    expect(
      at([{ id: "reduced", countryCode: "DE", taxClass: "reduced" }]),
    ).toBeNull();
    expect(at([{ id: "region", countryCode: "DE", region: "BY" }])).toBeNull();
  });

  it("taxes delivery at the main piece's rate when the rule says so", () => {
    const outcome = computeTax(
      input({
        lines: [
          { key: "small", amountMinor: 11800, taxClass: "standard" },
          { key: "big", amountMinor: 236000, taxClass: "standard" },
        ],
        shippingMinor: 5900,
      }),
    );
    expect(outcome.shipping).toEqual({
      rateBps: 1800,
      taxMinor: 900,
      ruleId: "r-il",
    });
    expect(outcome.taxMinor).toBe(1800 + 36000 + 900);
    const noDelivery = computeTax(
      input({
        shippingMinor: 5900,
        rules: [rule({ appliesToShipping: false })],
      }),
    );
    expect(noDelivery.shipping.taxMinor).toBe(0);
  });

  it("uses EU IOSS only up to EUR 150 of goods, and not without a rate", () => {
    const ioss = rule({
      id: "de-ioss",
      countryCode: "DE",
      rateBps: 1900,
      scheme: "eu_ioss",
      appliesToShipping: false,
    });
    const at = (amount: number, convert: TaxInput["convert"]) =>
      computeTax(
        input({
          country: "DE",
          market: "EU",
          currency: "ILS",
          lines: [{ key: "a", amountMinor: amount, taxClass: "standard" }],
          rules: [ioss],
          convert,
        }),
      );
    const toEur = (minor: number) => Math.round(minor / 4);
    // ILS 595 with 19% inside: 500 net = EUR 125, within the limit.
    expect(at(59500, toEur)).toMatchObject({ taxMinor: 9500, overLimit: null });
    // ILS 714 with 19% inside: 600 net = EUR 150 exactly, still within.
    expect(at(71400, toEur).taxMinor).toBe(11400);
    // ILS 1190: 1000 net = EUR 250, over: no tax collected, customs charges it.
    expect(at(119000, toEur)).toMatchObject({
      taxMinor: 0,
      breakdown: [],
      overLimit: { scheme: "eu_ioss", currency: "EUR", maxMinor: 15000 },
    });
    expect(at(59500, () => null)).toMatchObject({
      taxMinor: 0,
      overLimit: { scheme: "eu_ioss" },
    });
  });

  it("checks the UK limit in pounds on the value before tax", () => {
    const uk = rule({
      id: "gb",
      countryCode: "GB",
      scheme: "uk_low_value",
      rateBps: 2000,
    });
    const outcome = (amount: number) =>
      computeTax(
        input({
          country: "GB",
          market: "UK",
          currency: "GBP",
          lines: [{ key: "a", amountMinor: amount, taxClass: "standard" }],
          rules: [uk],
        }),
      );
    expect(outcome(16200).taxMinor).toBe(2700); // GBP 135 net
    expect(outcome(16300).taxMinor).toBe(0);
  });

  it("names a tax with its rate in the reader's language", () => {
    expect(rateLabel(1800)).toBe("18%");
    expect(rateLabel(550)).toBe("5.5%");
    expect(rateLabel(1750)).toBe("17.5%");
    expect(
      partLabel(
        { name: { en: "VAT", he: 'מע"מ' }, rateBps: 1800 },
        "he",
        "Tax",
      ),
    ).toBe('מע"מ 18%');
    expect(
      partLabel({ name: { en: "VAT" }, rateBps: 1800 }, "ar", "ضريبة"),
    ).toBe("VAT 18%");
    expect(partLabel({ name: { en: "" }, rateBps: 1800 }, "ar", "ضريبة")).toBe(
      "ضريبة 18%",
    );
  });

  it("changes day at midnight in Israel", () => {
    expect(storeDay(new Date("2026-12-16T21:59:00Z"))).toBe("2026-12-16");
    expect(storeDay(new Date("2026-12-16T22:00:00Z"))).toBe("2026-12-17");
    expect(storeDay(new Date("2026-07-16T21:00:00Z"))).toBe("2026-07-17");
  });
});

// ---------------------------------------------------------------- Morning documents (no network)

const sampleInput = (over: Partial<DocumentInput> = {}): DocumentInput => ({
  kind: "invoice",
  vatRegistered: true,
  lang: "he",
  currency: "ILS",
  date: "2026-12-17",
  remarks: "Order LX-TEST01",
  client: {
    name: "Dana Levi",
    email: "dana@example.com",
    address: "Rothschild 1",
    city: "Tel Aviv",
    zip: null,
    country: "IL",
    phone: "+972501234567",
  },
  lines: [
    {
      description: "Ring, 52",
      sku: "LX-RG-001",
      quantity: 2,
      unitMinor: 59000,
      vat: "included",
      vatRateBps: 1800,
    },
  ],
  payments: [
    {
      date: "2026-12-17",
      amountMinor: 118000,
      method: "card",
      cardBrand: "visa",
      last4: "4242",
      installments: 3,
      app: null,
      transactionId: "pi_1",
    },
  ],
  linkedDocumentId: null,
  ...over,
});

describe("Morning documents", () => {
  it("asks for a tax invoice / receipt with VAT inside the price and how it was paid", () => {
    const body = documentBody(sampleInput(), "live");
    expect(body).toMatchObject({
      type: 320,
      lang: "he",
      currency: "ILS",
      vatType: 0,
      client: {
        name: "Dana Levi",
        emails: ["dana@example.com"],
        country: "IL",
      },
      income: [
        {
          description: "Ring, 52",
          catalogNum: "LX-RG-001",
          quantity: 2,
          price: 590,
          vatType: 1,
          vatRate: 0.18,
        },
      ],
      payment: [
        {
          type: 3,
          price: 1180,
          cardType: 2,
          cardNum: "4242",
          dealType: 2,
          numPayments: 3,
        },
      ],
    });
    expect(JSON.stringify(body)).not.toContain("pi_1"); // card payments carry no provider id
  });

  it("emails no one from the sandbox", () => {
    expect(documentBody(sampleInput(), "test")).toMatchObject({
      client: { emails: [] },
    });
  });

  it("writes exports VAT-free, an exempt dealer's receipt, and a credit invoice linked to its invoice", () => {
    const exempt = sampleInput({
      lines: [{ ...sampleInput().lines[0]!, vat: "exempt", vatRateBps: 0 }],
    });
    expect(documentBody(exempt, "live")).toMatchObject({
      type: 320,
      vatType: 1,
      income: [{ vatType: 2 }],
    });
    expect(
      documentBody({ ...exempt, vatRegistered: false }, "live"),
    ).toMatchObject({ type: 400, vatType: 0 });
    const credit = documentBody(
      sampleInput({
        kind: "credit_note",
        payments: [],
        linkedDocumentId: "doc-1",
      }),
      "live",
    );
    expect(credit).toMatchObject({
      type: 330,
      linkedDocumentIds: ["doc-1"],
      linkType: "cancel",
    });
    expect(credit).not.toHaveProperty("payment");
  });

  it("writes Bit and PayPal payments as Morning names them", () => {
    const bit = documentBody(
      sampleInput({
        payments: [
          {
            ...sampleInput().payments[0]!,
            method: "app",
            app: "bit",
            installments: 1,
          },
        ],
      }),
      "live",
    );
    expect(bit).toMatchObject({
      payment: [{ type: 10, appType: 1, transactionId: "pi_1" }],
    });
    const paypal = documentBody(
      sampleInput({
        payments: [{ ...sampleInput().payments[0]!, method: "paypal" }],
      }),
      "live",
    );
    expect(paypal).toMatchObject({ payment: [{ type: 5 }] });
  });

  function fakeMorning(answers: Array<() => Response>) {
    const calls: Array<{ url: string; body: unknown; auth: string | null }> =
      [];
    const fetcher = async (url: string, init?: RequestInit) => {
      calls.push({
        url,
        body: init?.body ? JSON.parse(String(init.body)) : null,
        auth: new Headers(init?.headers).get("Authorization"),
      });
      const next = answers.shift();
      if (!next) throw new Error("no more answers");
      return next();
    };
    return { calls, fetcher };
  }
  const json = (status: number, body: unknown) => () =>
    new Response(JSON.stringify(body), { status });
  const token = json(200, {
    accessToken: "token-abcdefgh",
    tokenType: "Bearer",
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
  });

  it("signs in once, then issues the document in the sandbox", async () => {
    const fake = fakeMorning([
      token,
      json(201, {
        id: "d1",
        number: 20001,
        type: 320,
        url: { origin: "https://example.test/d1" },
      }),
      json(201, { id: "d2", number: "20002", type: 320 }),
    ]);
    const adapter = morningAdapter({
      mode: "test",
      clientId: "id",
      clientSecret: "secret",
      fetcher: fake.fetcher,
    });
    expect(await adapter.issue(sampleInput())).toEqual({
      providerDocumentId: "d1",
      number: "20001",
      documentType: 320,
      links: { origin: "https://example.test/d1" },
    });
    await adapter.issue(sampleInput());
    expect(fake.calls.map((call) => call.url)).toEqual([
      "https://api.sandbox.morning.dev/idp/v1/oauth/token",
      "https://sandbox.d.greeninvoice.co.il/api/v1/documents",
      "https://sandbox.d.greeninvoice.co.il/api/v1/documents",
    ]);
    expect(fake.calls[0]!.body).toEqual({
      grant_type: "client_credentials",
      client_id: "id",
      client_secret: "secret",
    });
    expect(fake.calls[1]!.auth).toBe("Bearer token-abcdefgh");
  });

  it("tells a refusal from a lost answer", async () => {
    const refused = morningAdapter({
      mode: "test",
      clientId: "id",
      clientSecret: "secret",
      fetcher: fakeMorning([
        token,
        json(400, { errorCode: 1010, errorMessage: "duplicate" }),
      ]).fetcher,
    });
    await expect(refused.issue(sampleInput())).rejects.toMatchObject({
      unknown: false,
      message: expect.stringContaining("1010"),
    });
    const lost = morningAdapter({
      mode: "test",
      clientId: "id",
      clientSecret: "secret",
      fetcher: fakeMorning([
        token,
        () => {
          throw new Error("socket hang up");
        },
      ]).fetcher,
    });
    await expect(lost.issue(sampleInput())).rejects.toMatchObject({
      unknown: true,
    });
    const down = morningAdapter({
      mode: "test",
      clientId: "id",
      clientSecret: "secret",
      fetcher: fakeMorning([token, json(503, {})]).fetcher,
    });
    await expect(down.issue(sampleInput())).rejects.toMatchObject({
      unknown: true,
    });
    const badKeys = morningAdapter({
      mode: "test",
      clientId: "id",
      clientSecret: "wrong",
      fetcher: fakeMorning([json(401, { error: "invalid_client" })]).fetcher,
    });
    await expect(badKeys.issue(sampleInput())).rejects.toMatchObject({
      unknown: false,
    });
  });

  it("reads its keys per mode from the server settings only", () => {
    expect(morningKeys("test", {})).toEqual({
      keys: null,
      missing: ["MORNING_TEST_CLIENT_ID", "MORNING_TEST_CLIENT_SECRET"],
    });
    expect(
      morningKeys("live", {
        MORNING_LIVE_CLIENT_ID: "a",
        MORNING_LIVE_CLIENT_SECRET: "b",
        MORNING_TEST_CLIENT_ID: "x",
      }).keys,
    ).toEqual({ clientId: "a", clientSecret: "b" });
  });

  it("chooses the document's language", () => {
    expect(documentLang("he", "DE")).toBe("he");
    expect(documentLang("ar", "IL")).toBe("he");
    expect(documentLang("ar", "AE")).toBe("en");
    expect(documentLang("en", "IL")).toBe("en");
  });
});

// ---------------------------------------------------------------- exchange rates (no network)

const boiReply = {
  exchangeRates: [
    {
      key: "USD",
      currentExchangeRate: 3.379,
      currentChange: -0.2,
      unit: 1,
      lastUpdate: "2026-12-16T13:26:05.3273995Z",
    },
    {
      key: "EUR",
      currentExchangeRate: 3.6173,
      currentChange: 0.1,
      unit: 1,
      lastUpdate: "2026-12-16T13:26:05.3273995Z",
    },
    {
      key: "GBP",
      currentExchangeRate: 4.312,
      currentChange: 0,
      unit: 1,
      lastUpdate: "2026-12-16T13:26:05.3273995Z",
    },
    {
      key: "JPY",
      currentExchangeRate: 2.18,
      currentChange: 0,
      unit: 100,
      lastUpdate: "2026-12-16T13:26:05.3273995Z",
    },
  ],
};

describe("Bank of Israel rates", () => {
  it("turns shekels per unit into the store's rates, for its own currencies only", () => {
    const rates = parseBankOfIsrael(boiReply);
    expect(rates.map((rate) => rate.quote)).toEqual(["USD", "EUR", "GBP"]);
    expect(rates[0]!.perUnit).toBe(3.379);
    expect(rates[0]!.rate).toBeCloseTo(1 / 3.379, 10);
    expect(rates[0]!.validFrom.toISOString()).toBe("2026-12-16T13:26:05.327Z");
  });

  it("refuses an answer it does not understand", () => {
    expect(() => parseBankOfIsrael({ rates: [] })).toThrow();
    expect(() =>
      parseBankOfIsrael({
        exchangeRates: [
          { key: "USD", currentExchangeRate: -1, unit: 1, lastUpdate: "x" },
        ],
      }),
    ).toThrow();
  });
});

// ---------------------------------------------------------------- with the database

let connection: Connection;
let db: Connection["db"];
let ownerId: string;

beforeAll(async () => {
  connection = connectPglite();
  await connection.migrate();
  await seedReferenceData(connection.db);
  await seedDemoCatalog(connection.db);
  await seedDemoShipping(connection.db);
  db = connection.db;
  const [user] = await db
    .insert(s.users)
    .values({ email: "owner@example.com", name: "Owner" })
    .returning({ id: s.users.id });
  ownerId = user!.id;
  // The owner's rates (1 ILS = x), so euro-priced delivery can be shown in shekels.
  const hourAgo = new Date(Date.now() - 3_600_000);
  await db.insert(s.exchangeRates).values(
    [
      ["USD", 1 / 3.4],
      ["EUR", 1 / 3.6],
      ["GBP", 1 / 4.3],
    ].map(([quote, rate]) => ({
      baseCurrency: "ILS",
      quoteCurrency: quote as string,
      rate: (rate as number).toFixed(10),
      source: "manual",
      validFrom: hourAgo,
    })),
  );
});

afterAll(async () => {
  await connection.close();
});

const ilVat: TaxRuleInput = {
  scope: { country: "IL" },
  taxClass: "standard",
  rateBps: 1800,
  scheme: "domestic",
  name: { en: "VAT", ar: "ضريبة القيمة المضافة", he: 'מע"מ' },
  appliesToShipping: true,
  validFrom: "2025-01-01",
  validTo: null,
  notes: null,
};

async function variantId(sku: string) {
  const [row] = await db
    .select({ id: s.productVariants.id })
    .from(s.productVariants)
    .where(eq(s.productVariants.sku, sku));
  if (!row) throw new Error(`no variant ${sku}`);
  return row.id;
}

function fakeProvider() {
  const state: { refunds: number[] } = { refunds: [] };
  const adapter: PaymentAdapter = {
    code: "stripe",
    async start(started) {
      return {
        kind: "redirect",
        url: `https://provider.test/pay/${started.paymentId}`,
        providerPaymentId: `sess_${started.paymentId}`,
      };
    },
    async lookup() {
      return { status: "pending" };
    },
    async parseWebhook({ rawBody }) {
      const message = JSON.parse(rawBody) as {
        id: string;
        paymentId: string;
        verdict: Verdict;
      };
      return {
        kind: "event",
        eventId: message.id,
        eventType: "test",
        signatureValid: true,
        payload: {},
        paymentId: message.paymentId,
        verdict: message.verdict,
      };
    },
    async refund(_payment, amountMinor) {
      state.refunds.push(amountMinor);
      return {
        status: "succeeded",
        providerRefundId: `re_${state.refunds.length}`,
      };
    },
  };
  const resolve: Resolver = (code) => (code === "stripe" ? adapter : null);
  return { state, resolve };
}

/** An order for `sku` delivered to `country`, taxed by the store's rules and paid (test mode). */
async function paidOrder(
  sku: string,
  country: string,
  locale: "en" | "ar" | "he" = "en",
) {
  // Store-priced delivery is offered in its own currency: euros for Europe.
  const currency = country === "IL" ? "ILS" : "EUR";
  const piece = await variantId(sku);
  await db
    .update(s.inventory)
    .set({ onHand: 5, reserved: 0 })
    .where(eq(s.inventory.variantId, piece));
  const bagId = await bag.createBag(
    db,
    { userId: null, tokenHash: `t-${Math.random()}` },
    locale,
    currency,
  );
  await bag.addToBag(db, bagId, piece, 1);
  const view = await bag.viewBag(db, bagId, locale, currency);
  const { options } = await deliveryOptions(
    db,
    { countryCode: country },
    view,
    locale,
  );
  const method =
    options.find((option) => option.source === "store") ?? options[0]!;
  const tax = await bagTax(db, view, country, method);
  const placed = await placeOrder(db, {
    cartId: bagId,
    view,
    email: "dana@example.com",
    address: {
      fullName: "Dana Levi",
      line1: "Main street 1",
      city: "City",
      countryCode: country,
      phone: "+972501234567",
    },
    method,
    userId: null,
    locale,
    tax,
    incoterm: country === "IL" ? null : method.incoterm,
  });
  const provider = fakeProvider();
  const started = await beginPayment(
    db,
    {
      orderId: placed.orderId,
      provider: "stripe",
      mode: "test",
      locale,
      baseUrl: "https://shop.test",
      accessToken: placed.accessToken,
      maxInstallments: 1,
      deliveryLabel: "Standard",
    },
    provider.resolve,
  );
  await handleWebhook(
    db,
    "stripe",
    "test",
    {
      headers: new Headers(),
      query: new URLSearchParams(),
      rawBody: JSON.stringify({
        id: `evt_${placed.orderId}`,
        paymentId: started.paymentId,
        verdict: {
          status: "captured",
          amountMinor: placed.totalMinor,
          currency,
          reference: started.paymentId,
          cardBrand: "visa",
          cardLast4: "4242",
        },
      }),
    },
    provider.resolve,
  );
  const [order] = await db
    .select()
    .from(s.orders)
    .where(eq(s.orders.id, placed.orderId));
  return { order: order!, view, tax, provider, paymentId: started.paymentId };
}

let documentCount = 0;

function fakeInvoices() {
  const issued: DocumentInput[] = [];
  let next: "ok" | "refuse" | "lost" = "ok";
  const adapter: InvoiceAdapter = {
    code: "morning",
    mode: "test",
    async issue(document) {
      if (next === "refuse")
        throw new InvoiceError(
          "Morning refused (400, 2100: bad client)",
          false,
        );
      if (next === "lost")
        throw new InvoiceError("Morning could not be reached", true);
      issued.push(document);
      documentCount++;
      return {
        providerDocumentId: `doc-${documentCount}`,
        number: String(30000 + documentCount),
        documentType:
          document.kind === "credit_note"
            ? 330
            : document.vatRegistered
              ? 320
              : 400,
        links: { origin: `https://example.test/doc-${documentCount}` },
      };
    },
  };
  const resolve = (mode: "test" | "live") => (mode === "test" ? adapter : null);
  return {
    issued,
    resolve,
    set(answer: typeof next) {
      next = answer;
    },
  };
}

describe("tax rules in the panel", () => {
  it("starts a rule off, and switches it on only after the check is recorded", async () => {
    const id = await saveTaxRule(db, null, ilVat, ownerId);
    const [row] = await db
      .select()
      .from(s.taxRules)
      .where(eq(s.taxRules.id, id));
    expect(row).toMatchObject({
      isActive: false,
      reviewedAt: null,
      rateBps: 1800,
    });
    await expect(setTaxRuleActive(db, id, true, ownerId)).rejects.toThrow(
      TaxRefused,
    );
    await reviewTaxRule(db, id, ownerId);
    await setTaxRuleActive(db, id, true, ownerId);
    const [on] = await db
      .select()
      .from(s.taxRules)
      .where(eq(s.taxRules.id, id));
    expect(on).toMatchObject({ isActive: true, reviewedByUserId: ownerId });
  });

  it("refuses a second rule switched on for the same place, kind and day", async () => {
    const twin = await saveTaxRule(
      db,
      null,
      { ...ilVat, rateBps: 1700 },
      ownerId,
    );
    await reviewTaxRule(db, twin, ownerId);
    await expect(setTaxRuleActive(db, twin, true, ownerId)).rejects.toThrow(
      /Another rule/,
    );
    await deleteTaxRule(db, twin, ownerId);
    expect(
      await db.select().from(s.taxRules).where(eq(s.taxRules.id, twin)),
    ).toEqual([]);
  });

  it("switches a rule off and clears its check when what it charges changes", async () => {
    const id = await saveTaxRule(
      db,
      null,
      { ...ilVat, scope: { country: "CY" }, rateBps: 1900 },
      ownerId,
    );
    await reviewTaxRule(db, id, ownerId);
    await setTaxRuleActive(db, id, true, ownerId);
    expect(
      await saveTaxRule(
        db,
        id,
        {
          ...ilVat,
          scope: { country: "CY" },
          rateBps: 1900,
          notes: "From the accountant",
        },
        ownerId,
      ),
    ).toBe("Saved.");
    expect(
      await saveTaxRule(
        db,
        id,
        { ...ilVat, scope: { country: "CY" }, rateBps: 1950 },
        ownerId,
      ),
    ).toMatch(/switched off/);
    const [row] = await db
      .select()
      .from(s.taxRules)
      .where(eq(s.taxRules.id, id));
    expect(row).toMatchObject({
      isActive: false,
      reviewedAt: null,
      rateBps: 1950,
    });
    await deleteTaxRule(db, id, ownerId);
  });

  it("refuses rates and places that make no sense", async () => {
    await expect(
      saveTaxRule(db, null, { ...ilVat, rateBps: 12000 }, ownerId),
    ).rejects.toThrow(TaxRefused);
    await expect(
      saveTaxRule(db, null, { ...ilVat, scope: { country: "ZZ" } }, ownerId),
    ).rejects.toThrow(TaxRefused);
    await expect(
      saveTaxRule(
        db,
        null,
        { ...ilVat, validFrom: "2026-01-01", validTo: "2025-01-01" },
        ownerId,
      ),
    ).rejects.toThrow(TaxRefused);
  });
});

describe("tax at checkout and on orders", () => {
  it("works out the VAT inside an Israeli bag and keeps it on the order and its lines", async () => {
    const { order, view, tax } = await paidOrder("LX-RG-001-SILVER-52", "IL");
    const line = view.lines[0]!;
    expect(tax.taxMinor).toBeGreaterThan(0);
    expect(tax.addedMinor).toBe(0);
    expect(order.taxMinor).toBe(tax.taxMinor);
    expect(order.pricesIncludeTax).toBe(true);
    expect(order.totalMinor).toBe(order.subtotalMinor + order.shippingMinor);
    expect(order.taxBreakdown).toEqual([
      expect.objectContaining({
        rateBps: 1800,
        scheme: "domestic",
        countryCode: "IL",
        name: expect.objectContaining({ en: "VAT" }),
      }),
    ]);
    const [item] = await db
      .select()
      .from(s.orderItems)
      .where(eq(s.orderItems.orderId, order.id));
    expect(item).toMatchObject({
      taxRateBps: 1800,
      taxMinor: taxOn(line.lineMinor, 1800, true),
    });
    expect(order.incoterm).toBeNull();
    expect(order.paidAt).not.toBeNull();
  });

  it("adds tax on top where the market's prices exclude it", async () => {
    await db
      .update(s.markets)
      .set({ pricesIncludeTax: false })
      .where(eq(s.markets.code, "IL"));
    try {
      const piece = await variantId("LX-RG-001-SILVER-54");
      const bagId = await bag.createBag(
        db,
        { userId: null, tokenHash: `t-${Math.random()}` },
        "en",
        "ILS",
      );
      await bag.addToBag(db, bagId, piece, 1);
      const view = await bag.viewBag(db, bagId, "en", "ILS");
      const { options } = await deliveryOptions(
        db,
        { countryCode: "IL" },
        view,
        "en",
      );
      const method = options[0]!;
      const tax = await bagTax(db, view, "IL", method);
      const totals = quote(view, method, tax);
      expect(tax.addedMinor).toBe(tax.taxMinor);
      expect(totals.totalMinor).toBe(
        totals.subtotalMinor + (method.priceMinor ?? 0) + tax.addedMinor,
      );
    } finally {
      await db
        .update(s.markets)
        .set({ pricesIncludeTax: true })
        .where(eq(s.markets.code, "IL"));
    }
  });

  it("charges no Israeli VAT on a parcel abroad and records who pays duties", async () => {
    const { order } = await paidOrder("LX-RG-001-SILVER-54", "DE");
    expect(order.taxMinor).toBe(0);
    expect(order.incoterm).toBe("DAP");
  });

  it("reads each piece's kind of goods", async () => {
    const piece = await variantId("LX-RG-001-SILVER-52");
    const outcome = await taxFor(db, {
      country: "IL",
      currency: "ILS",
      lines: [{ variantId: piece, amountMinor: 118000 }],
      shippingMinor: 0,
    });
    expect(outcome.lines[0]).toMatchObject({
      key: piece,
      rateBps: 1800,
      taxMinor: 18000,
    });
    const unknown = await taxFor(db, {
      country: "XX",
      currency: "ILS",
      lines: [{ variantId: piece, amountMinor: 118000 }],
      shippingMinor: 0,
    });
    expect(unknown.taxMinor).toBe(0);
  });

  it("keeps a rule orders used: its rate stays, only an end date can be added", async () => {
    const [rule] = await db
      .select()
      .from(s.taxRules)
      .where(
        and(eq(s.taxRules.countryCode, "IL"), eq(s.taxRules.isActive, true)),
      );
    await expect(
      saveTaxRule(db, rule!.id, { ...ilVat, rateBps: 1900 }, ownerId),
    ).rejects.toThrow(/stay as they were/);
    await setTaxRuleActive(db, rule!.id, false, ownerId);
    await expect(deleteTaxRule(db, rule!.id, ownerId)).rejects.toThrow(/kept/);
    await saveTaxRule(
      db,
      rule!.id,
      { ...ilVat, validTo: "2099-01-01" },
      ownerId,
    );
    await saveTaxRule(db, rule!.id, ilVat, ownerId);
    await reviewTaxRule(db, rule!.id, ownerId);
    await setTaxRuleActive(db, rule!.id, true, ownerId);
  });
});

describe("tax documents", () => {
  const business = {
    legalName: "Luxera Ltd",
    taxId: "515000000",
    line1: "Rothschild 1",
    city: "Tel Aviv",
    postalCode: "6688101",
    countryCode: "IL",
    vatRegistered: true,
    iossNumber: "",
    ukVatNumber: "",
  };

  it("cannot be switched on without the business details and Morning's keys", async () => {
    await expect(setInvoicing(db, true, ownerId)).rejects.toThrow(
      /business details/,
    );
    expect(
      await saveBusiness(db, { ...business, taxId: "1" }, ownerId),
    ).toMatchObject({ ok: false, fields: { taxId: expect.any(String) } });
    expect(
      await saveBusiness(db, { ...business, iossNumber: "IM123" }, ownerId),
    ).toMatchObject({ ok: false });
    expect(await saveBusiness(db, business, ownerId)).toEqual({ ok: true });
    await expect(setInvoicing(db, true, ownerId)).rejects.toThrow(
      /MORNING_TEST_CLIENT_ID/,
    );
    // As if the keys were set: the switch itself.
    await writeSetting(
      db,
      "tax.invoicing",
      {
        enabled: true,
        since: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      },
      ownerId,
    );
  });

  it("issues one invoice for a paid order, with VAT inside each line and the card payment", async () => {
    const fake = fakeInvoices();
    const { order } = await paidOrder("LX-RG-001-SILVER-52", "IL", "ar");
    const row = await issueInvoice(db, fake.resolve, order.id, ownerId);
    expect(row).toMatchObject({
      status: "issued",
      number: expect.stringMatching(/^300\d\d$/),
      environment: "test",
      lang: "he",
      amountMinor: order.totalMinor,
      taxMinor: order.taxMinor,
    });
    const sent = fake.issued[0]!;
    expect(sent.lines[0]).toMatchObject({ vat: "included", vatRateBps: 1800 });
    expect(sent.payments).toEqual([
      expect.objectContaining({
        amountMinor: order.totalMinor,
        method: "card",
        last4: "4242",
      }),
    ]);
    expect(sent.remarks).toContain(order.number);
    await expect(
      issueInvoice(db, fake.resolve, order.id, ownerId),
    ).rejects.toThrow(/already has/);
    expect(fake.issued).toHaveLength(1);
    expect(await customerDocuments(db, order.id)).toEqual([
      expect.objectContaining({
        kind: "invoice",
        number: row.number,
        environment: "test",
      }),
    ]);
  });

  it("never lets an issued document be changed or deleted", async () => {
    const [doc] = await db
      .select()
      .from(s.invoiceDocuments)
      .where(eq(s.invoiceDocuments.status, "issued"))
      .limit(1);
    await expect(
      db
        .update(s.invoiceDocuments)
        .set({ number: "99999" })
        .where(eq(s.invoiceDocuments.id, doc!.id)),
    ).rejects.toThrow();
    await expect(
      db.delete(s.invoiceDocuments).where(eq(s.invoiceDocuments.id, doc!.id)),
    ).rejects.toThrow();
  });

  it("writes a parcel abroad as an export, without VAT", async () => {
    const fake = fakeInvoices();
    const { order } = await paidOrder("LX-RG-001-SILVER-54", "DE");
    const row = await issueInvoice(db, fake.resolve, order.id, null);
    expect(row.status).toBe("issued");
    expect(fake.issued[0]!.lang).toBe("en");
    expect(fake.issued[0]!.lines.every((line) => line.vat === "exempt")).toBe(
      true,
    );
  });

  it("keeps a document whose answer was lost for a person to check, then settles it", async () => {
    const fake = fakeInvoices();
    fake.set("lost");
    const { order } = await paidOrder("LX-RG-001-SILVER-52", "IL");
    const row = await issueInvoice(db, fake.resolve, order.id, ownerId);
    expect(row.status).toBe("unknown");
    fake.set("ok");
    await expect(
      issueInvoice(db, fake.resolve, order.id, ownerId),
    ).rejects.toThrow(/already has/);
    await expect(
      settleUnknown(db, row.id, { issuedNumber: "abc" }, ownerId),
    ).rejects.toThrow(InvoicingRefused);
    await settleUnknown(db, row.id, "not_issued", ownerId);
    const again = await issueInvoice(db, fake.resolve, order.id, ownerId);
    expect(again.status).toBe("issued");
    expect(
      (await orderDocuments(db, order.id)).map((doc) => doc.status),
    ).toEqual(["failed", "issued"]);
  });

  it("records a refusal, so it can be tried again", async () => {
    const fake = fakeInvoices();
    fake.set("refuse");
    const { order } = await paidOrder("LX-RG-001-SILVER-52", "IL");
    const row = await issueInvoice(db, fake.resolve, order.id, ownerId);
    expect(row).toMatchObject({
      status: "failed",
      error: expect.stringContaining("2100"),
    });
    fake.set("ok");
    expect(
      (await issueInvoice(db, fake.resolve, order.id, ownerId)).status,
    ).toBe("issued");
  });

  it("refuses an Israeli order taken without a VAT rule rather than issue it without VAT", async () => {
    const fake = fakeInvoices();
    const [rule] = await db
      .select()
      .from(s.taxRules)
      .where(
        and(eq(s.taxRules.countryCode, "IL"), eq(s.taxRules.isActive, true)),
      );
    await setTaxRuleActive(db, rule!.id, false, ownerId);
    try {
      const { order } = await paidOrder("LX-RG-001-SILVER-52", "IL");
      expect(order.taxMinor).toBe(0);
      await expect(
        issueInvoice(db, fake.resolve, order.id, ownerId),
      ).rejects.toThrow(/without a VAT rule/);
      // Issued by the job, the reason stays on the order for staff.
      await expect(
        issueInvoice(db, fake.resolve, order.id, null),
      ).rejects.toThrow(InvoicingRefused);
      const docs = await orderDocuments(db, order.id);
      expect(docs).toEqual([
        expect.objectContaining({
          status: "failed",
          error: expect.stringContaining("VAT rule"),
        }),
      ]);
    } finally {
      await setTaxRuleActive(db, rule!.id, true, ownerId);
    }
  });

  it("issues the credit invoice for a refund, linked to the invoice", async () => {
    const fake = fakeInvoices();
    const { order, provider, paymentId } = await paidOrder(
      "LX-RG-001-SILVER-52",
      "IL",
    );
    const invoice = await issueInvoice(db, fake.resolve, order.id, ownerId);
    const outcome = await refundPayment(
      db,
      { paymentId, amountMinor: 10000, reason: "Size", actorUserId: ownerId },
      provider.resolve,
    );
    expect(outcome.status).toBe("succeeded");
    const credit = await issueCreditNote(
      db,
      fake.resolve,
      outcome.refundId,
      ownerId,
    );
    expect(credit).toMatchObject({
      kind: "credit_note",
      status: "issued",
      amountMinor: 10000,
      taxMinor: taxOn(10000, 1800, true),
    });
    expect(fake.issued[1]).toMatchObject({
      kind: "credit_note",
      linkedDocumentId: invoice.providerDocumentId,
      payments: [],
      lines: [
        expect.objectContaining({
          unitMinor: 10000,
          vat: "included",
          vatRateBps: 1800,
        }),
      ],
    });
    await expect(
      issueCreditNote(db, fake.resolve, outcome.refundId, ownerId),
    ).rejects.toThrow(/already has/);
  });

  it("lets the background job issue what is missing, once", async () => {
    const fake = fakeInvoices();
    const { order } = await paidOrder("LX-RG-001-SILVER-52", "IL");
    const first = await issueMissingDocuments(db, fake.resolve, 50);
    expect(first.issued).toBeGreaterThanOrEqual(1);
    expect((await orderDocuments(db, order.id))[0]).toMatchObject({
      status: "issued",
    });
    const count = fake.issued.length;
    await issueMissingDocuments(db, fake.resolve, 50);
    expect(fake.issued.length).toBe(count);
  });

  it("does nothing while tax documents are off", async () => {
    await writeSetting(
      db,
      "tax.invoicing",
      { enabled: false, since: null },
      ownerId,
    );
    const fake = fakeInvoices();
    const { order } = await paidOrder("LX-RG-001-SILVER-52", "IL");
    await expect(
      issueInvoice(db, fake.resolve, order.id, ownerId),
    ).rejects.toThrow(/switched off/);
    expect(await issueMissingDocuments(db, fake.resolve)).toEqual({
      issued: 0,
      failed: 0,
    });
  });
});

describe("tax report", () => {
  it("adds up paid test orders by month, country and tax", async () => {
    const { from, to } = reportMonths(undefined, undefined);
    const rows = await taxReport(db, from, to, "test");
    const israel = rows.find(
      (row) => row.country === "IL" && row.scheme === "domestic",
    );
    expect(israel?.orders).toBeGreaterThan(3);
    expect(israel?.taxMinor).toBeGreaterThan(0);
    expect(israel?.refundedMinor).toBe(10000);
    expect(rows.find((row) => row.country === "DE")?.scheme).toBe("none");
    expect(await taxReport(db, from, to, "live")).toEqual([]);
  });

  it("reads months in Israel time", () => {
    const winter = reportMonths("2026-12", "2026-12");
    expect(winter.from.toISOString()).toBe("2026-11-30T22:00:00.000Z");
    expect(winter.to.toISOString()).toBe("2026-12-31T22:00:00.000Z");
    const summer = reportMonths("2026-07", "2026-06");
    expect(summer.fromMonth).toBe("2026-06");
    expect(summer.from.toISOString()).toBe("2026-05-31T21:00:00.000Z");
    expect(reportMonths("nonsense", undefined).fromMonth).toMatch(
      /^\d{4}-\d{2}$/,
    );
  });
});

describe("currencies and rates", () => {
  it("fetches the Bank of Israel's rates once, and only when asked to", async () => {
    let calls = 0;
    const fetcher = async () => {
      calls++;
      return new Response(JSON.stringify(boiReply), { status: 200 });
    };
    expect(await fetchRatesIfDue(db, fetcher)).toBe(
      "not fetched automatically",
    );
    expect(calls).toBe(0);
    expect((await fetchBankOfIsrael(db, fetcher)).added).toBe(3);
    expect((await fetchBankOfIsrael(db, fetcher)).added).toBe(0);
    const [usd] = await db
      .select()
      .from(s.exchangeRates)
      .where(
        and(
          eq(s.exchangeRates.quoteCurrency, "USD"),
          eq(s.exchangeRates.source, "Bank of Israel"),
        ),
      );
    expect(Number(usd!.rate)).toBeCloseTo(1 / 3.379, 8);
    await writeSetting(db, RATES_FEED_KEY, { auto: true }, ownerId);
    expect(await fetchRatesIfDue(db, fetcher)).toBe("no new rates");
    expect(await fetchRatesIfDue(db, fetcher)).toBe("fetched recently");
    const failing = async () => new Response("down", { status: 503 });
    expect(
      await fetchRatesIfDue(db, failing, new Date(Date.now() + 4 * 3_600_000)),
    ).toMatch(/^failed/);
  });

  it("takes a rate typed as banks quote it, and asks before a big jump", async () => {
    expect(await addManualRate(db, "USD", "3.41", false, ownerId)).toBe(3.41);
    await expect(
      addManualRate(db, "USD", "34.1", false, ownerId),
    ).rejects.toThrow(CurrencyRefused);
    await expect(
      addManualRate(db, "USD", "abc", false, ownerId),
    ).rejects.toThrow(CurrencyRefused);
    await expect(addManualRate(db, "ILS", "1", false, ownerId)).rejects.toThrow(
      CurrencyRefused,
    );
    const [latest] = await db
      .select()
      .from(s.exchangeRates)
      .where(eq(s.exchangeRates.quoteCurrency, "USD"))
      .orderBy(sql`${s.exchangeRates.validFrom} desc`)
      .limit(1);
    expect(latest).toMatchObject({ source: "manual" });
    expect(Number(latest!.rate)).toBeCloseTo(1 / 3.41, 8);
  });

  it("offers only the currencies switched on, and always the base one", async () => {
    await expect(
      saveCurrency(db, "ILS", { isActive: false, rounding: "none" }, ownerId),
    ).rejects.toThrow(CurrencyRefused);
    await saveCurrency(
      db,
      "GBP",
      { isActive: false, rounding: "ninety" },
      ownerId,
    );
    expect(await activeCurrencies(db)).not.toContain("GBP");
    expect(await activeCurrencies(db)).toContain("ILS");
    await saveCurrency(
      db,
      "GBP",
      { isActive: true, rounding: "ninety" },
      ownerId,
    );
    expect(await activeCurrencies(db)).toContain("GBP");
  });
});

describe("store pages", () => {
  it("splits plain text into headings, paragraphs and lists", () => {
    expect(
      pageBlocks(
        "## Returns\nWithin 30 days.\n\n- Unworn\n- With its box\nThanks\n\nLast <b>line</b>",
      ),
    ).toEqual([
      { kind: "heading", text: "Returns" },
      { kind: "paragraph", text: "Within 30 days." },
      { kind: "list", items: ["Unworn", "With its box"] },
      { kind: "paragraph", text: "Thanks" },
      { kind: "paragraph", text: "Last <b>line</b>" },
    ]);
  });

  it("publishes a page only in all three languages", async () => {
    const texts = {
      en: { title: "Returns", body: "Within 30 days." },
      ar: { title: "الإرجاع", body: "خلال 30 يومًا." },
      he: { title: "", body: "" },
    };
    await expect(savePage(db, "returns", texts, true, ownerId)).rejects.toThrow(
      PageRefused,
    );
    await savePage(db, "returns", texts, false, ownerId);
    expect(await publishedPages(db, "en")).toEqual([]);
    await savePage(
      db,
      "returns",
      { ...texts, he: { title: "החזרות", body: "תוך 30 יום." } },
      true,
      ownerId,
    );
    expect(await publishedPages(db, "he")).toEqual([
      { kind: "returns", title: "החזרות" },
    ]);
    expect((await publishedPage(db, "returns", "ar"))?.body).toBe(
      "خلال 30 يومًا.",
    );
    await savePage(
      db,
      "returns",
      { ...texts, he: { title: "החזרות", body: "תוך 30 יום." } },
      false,
      ownerId,
    );
    expect(await publishedPage(db, "returns", "en")).toBeNull();
  });

  it("lists what still lacks a translation", async () => {
    const gaps = await translationGaps(db);
    expect(gaps.counts.products).toBeGreaterThan(0);
    expect(Array.isArray(gaps.productGaps)).toBe(true);
    expect(gaps.pageGaps).toEqual([]);
  });
});
