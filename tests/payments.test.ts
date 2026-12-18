import { createHmac } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectPglite, type Connection } from "@/db/connect";
import * as s from "@/db/schema";
import { seedDemoCatalog } from "@/db/seed/demo";
import { seedDemoShipping } from "@/db/seed/demo-shipping";
import { seedReferenceData } from "@/db/seed/reference";
import * as bag from "@/lib/bag/core";
import { deliveryOptions } from "@/lib/checkout/core";
import { OutOfStock, canView, placeOrder } from "@/lib/orders/core";
import {
  beginPayment,
  expireOrders,
  handleWebhook,
  refreshPayment,
  refundPayment,
  RefundRefused,
  settle,
  type Resolver,
} from "@/lib/payments/core";
import { toDecimal, toMinor, scrub } from "@/lib/payments/http";
import { readKeys } from "@/lib/payments/keys";
import { lowProfileVerdict } from "@/lib/payments/providers/cardcom";
import { growName, israeliMobile } from "@/lib/payments/providers/grow";
import {
  transactionVerdict,
  verifyPayPlusHash,
} from "@/lib/payments/providers/payplus";
import {
  sessionVerdict,
  verifyStripeSignature,
} from "@/lib/payments/providers/stripe";
import {
  tranzilaFields,
  tranzilaHeaders,
} from "@/lib/payments/providers/tranzila";
import {
  availableProviders,
  providerStates,
  setProviderEnabled,
} from "@/lib/payments/registry";
import type { PaymentAdapter, Verdict } from "@/lib/payments/types";
import { sha256 } from "@/lib/security/tokens";
import { noTax } from "./support/tax";

// ---------- Provider message checks (no network) ----------

describe("Stripe signatures", () => {
  const secret = "whsec_test";
  const body = '{"id":"evt_1"}';
  const sign = (t: number, payload = body) =>
    `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex")}`;

  it("accepts a fresh, correctly signed message", () => {
    expect(
      verifyStripeSignature(sign(1_000_000), body, secret, 1_000_100),
    ).toBe("ok");
  });
  it("refuses a changed body, a wrong secret or no header", () => {
    expect(
      verifyStripeSignature(
        sign(1_000_000),
        '{"id":"evt_2"}',
        secret,
        1_000_000,
      ),
    ).toBe("bad_signature");
    expect(
      verifyStripeSignature(sign(1_000_000), body, "whsec_other", 1_000_000),
    ).toBe("bad_signature");
    expect(verifyStripeSignature(null, body, secret)).toBe("bad_signature");
  });
  it("refuses a replay older than five minutes", () => {
    expect(
      verifyStripeSignature(sign(1_000_000), body, secret, 1_000_301),
    ).toBe("too_old");
  });
  it("counts only a complete, paid session as captured", () => {
    const paid = sessionVerdict({
      status: "complete",
      payment_status: "paid",
      currency: "eur",
      amount_total: 12500,
      client_reference_id: "pay-1",
      payment_intent: {
        id: "pi_1",
        latest_charge: {
          payment_method_details: { card: { brand: "visa", last4: "4242" } },
        },
      },
    });
    expect(paid).toMatchObject({
      status: "captured",
      currency: "EUR",
      amountMinor: 12500,
      reference: "pay-1",
      cardLast4: "4242",
    });
    expect(
      sessionVerdict({ status: "complete", payment_status: "unpaid" }).status,
    ).toBe("pending");
    expect(sessionVerdict({ status: "open" }).status).toBe("pending");
  });
});

describe("PayPlus callbacks", () => {
  const secret = "payplus-secret";
  const body = JSON.stringify({
    transaction: { status_code: "000", amount: 120.5 },
  });
  const hash = createHmac("sha256", secret).update(body).digest("base64");
  it("accepts PayPlus's hash and refuses anything else", () => {
    const ok = new Headers({ "user-agent": "PayPlus", hash });
    expect(verifyPayPlusHash(ok, body, secret)).toBe(true);
    expect(verifyPayPlusHash(ok, body.replace("120.5", "1.5"), secret)).toBe(
      false,
    );
    expect(
      verifyPayPlusHash(
        new Headers({ "user-agent": "curl", hash }),
        body,
        secret,
      ),
    ).toBe(false);
    expect(
      verifyPayPlusHash(new Headers({ "user-agent": "PayPlus" }), body, secret),
    ).toBe(false);
  });
  it("reads only status 000 as paid", () => {
    expect(
      transactionVerdict({
        status_code: "000",
        amount: "120.50",
        currency: "ILS",
        more_info: "p",
      }),
    ).toMatchObject({ status: "captured", amountMinor: 12050, reference: "p" });
    expect(
      transactionVerdict({ status_code: "006", currency: "ILS" }).status,
    ).toBe("failed");
  });
});

describe("Cardcom, Tranzila and Grow messages", () => {
  it("Cardcom: paid only with a finished transaction", () => {
    expect(
      lowProfileVerdict({
        ResponseCode: 0,
        ReturnValue: "p",
        TranzactionInfo: {
          ResponseCode: 0,
          Amount: 99.9,
          CoinId: 1,
          Last4CardDigitsString: "0000",
        },
      }),
    ).toMatchObject({
      status: "captured",
      amountMinor: 9990,
      currency: "ILS",
      cardLast4: "0000",
    });
    expect(lowProfileVerdict({ ResponseCode: 0 }).status).toBe("pending");
    expect(
      lowProfileVerdict({
        ResponseCode: 0,
        TranzactionInfo: { ResponseCode: 33, CoinId: 1 },
      }).status,
    ).toBe("failed");
  });
  it("Tranzila: signs API calls as its docs describe", () => {
    const headers = tranzilaHeaders(
      "app",
      "secret",
      1700000000,
      "ab".repeat(40),
    );
    expect(headers["X-tranzila-api-access-token"]).toBe(
      createHmac("sha256", `secret1700000000${"ab".repeat(40)}`)
        .update("app")
        .digest("hex"),
    );
    expect(headers["X-tranzila-api-request-time"]).toBe("1700000000");
  });
  it("Tranzila: reads result fields from a form, JSON or the address", () => {
    const query = new URLSearchParams("p=1&k=2");
    expect(tranzilaFields("Response=000&index=55", query).get("index")).toBe(
      "55",
    );
    expect(
      tranzilaFields('{"Response":"000","index":56}', query).get("index"),
    ).toBe("56");
    expect(tranzilaFields("", query).get("p")).toBe("1");
  });
  it("Grow: Israeli mobiles and full names only", () => {
    expect(israeliMobile("+972 50-123-4567")).toBe("0501234567");
    expect(israeliMobile("0521234567")).toBe("0521234567");
    expect(israeliMobile("+44 7700 900123")).toBeNull();
    expect(israeliMobile("031234567")).toBeNull();
    expect(growName("Dana Levi")).toBe("Dana Levi");
    expect(growName("Dana")).toBeNull();
  });
});

describe("amounts and stored messages", () => {
  it("converts amounts as text, never through floating point", () => {
    expect(toDecimal(12345, "ILS")).toBe("123.45");
    expect(toDecimal(5, "EUR")).toBe("0.05");
    expect(toMinor("123.45", "ILS")).toBe(12345);
    expect(toMinor(0.1 + 0.2, "ILS")).toBeNull(); // 0.30000000000000004 is not an amount
    expect(toMinor("12.345", "ILS")).toBeNull();
    expect(toMinor("-5", "ILS")).toBeNull();
  });
  it("never keeps card numbers, tokens or personal details", () => {
    const kept = scrub({
      card_number: "4580458045804580",
      note: "card 4580458045804580",
      cvv: "123",
      token: "tok_secret",
      email: "dana@example.com",
      amount: 10,
    });
    const text = JSON.stringify(kept);
    for (const value of [
      "4580458045804580",
      "tok_secret",
      "dana@example.com",
      '"123"',
    ])
      expect(text).not.toContain(value);
    expect(kept).toMatchObject({ note: "card ••••4580", amount: 10 });
  });
});

describe("provider keys", () => {
  it("are read per mode and never mixed", () => {
    const source = {
      STRIPE_TEST_SECRET_KEY: "sk_test_abc",
      STRIPE_TEST_WEBHOOK_SECRET: "whsec_abc",
      STRIPE_LIVE_SECRET_KEY: "sk_test_oops",
      STRIPE_LIVE_WEBHOOK_SECRET: "whsec_abc",
    };
    expect(readKeys("stripe", "test", source).keys).not.toBeNull();
    const live = readKeys("stripe", "live", source);
    expect(live.keys).toBeNull();
    expect(live.problems.join(" ")).toContain("STRIPE_LIVE_SECRET_KEY");
    expect(readKeys("cardcom", "test", {}).missing).toEqual([
      "CARDCOM_TEST_TERMINAL_NUMBER",
      "CARDCOM_TEST_API_NAME",
    ]);
  });
});

// ---------- The payment engine, on a real (in-memory) database ----------

let connection: Connection;
let db: Connection["db"];

beforeAll(async () => {
  connection = connectPglite();
  await connection.migrate();
  await seedReferenceData(connection.db);
  await seedDemoCatalog(connection.db);
  await seedDemoShipping(connection.db);
  db = connection.db;
});

afterAll(async () => {
  await connection.close();
});

/**
 * A stand-in provider. It is used only by these tests: it says what the test tells it to, the way a
 * provider's signed webhook or server-to-server answer would.
 */
function fakeProvider() {
  const state: {
    next: Verdict;
    refunds: number[];
    started: number;
    page?: string;
  } = {
    next: { status: "pending" },
    refunds: [],
    started: 0,
  };
  const adapter: PaymentAdapter = {
    code: "stripe",
    async start(input) {
      state.started++;
      return {
        kind: "redirect",
        url: state.page ?? `https://provider.test/pay/${input.paymentId}`,
        providerPaymentId: `sess_${input.paymentId}`,
      };
    },
    async lookup() {
      return state.next;
    },
    async parseWebhook({ rawBody, query }) {
      const message = JSON.parse(rawBody) as {
        id: string;
        paymentId: string;
        verdict?: Verdict;
        signed: boolean;
      };
      if (message.signed)
        return {
          kind: "event",
          eventId: message.id,
          eventType: "test",
          signatureValid: true,
          payload: {},
          paymentId: message.paymentId,
          verdict: message.verdict,
        };
      return {
        kind: "event",
        eventId: message.id,
        eventType: "test",
        signatureValid: false,
        payload: {},
        paymentId: message.paymentId,
        callbackKey: query.get("k") ?? "",
        lookupHint: {},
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

async function variantId(sku: string) {
  const [row] = await db
    .select({ id: s.productVariants.id })
    .from(s.productVariants)
    .where(eq(s.productVariants.sku, sku));
  if (!row) throw new Error(`no variant ${sku}`);
  return row.id;
}

async function stockOf(id: string) {
  const [row] = await db
    .select({
      onHand: sql<number>`sum(${s.inventory.onHand})::int`,
      reserved: sql<number>`sum(${s.inventory.reserved})::int`,
    })
    .from(s.inventory)
    .where(eq(s.inventory.variantId, id));
  return row!;
}

const address = {
  fullName: "Dana Levi",
  line1: "Rothschild 1",
  city: "Tel Aviv",
  countryCode: "IL",
  phone: "+972501234567",
};

/** A bag holding `quantity` of the piece, ordered for delivery in Israel. */
async function order(sku: string, quantity = 1, onHand = 5) {
  const piece = await variantId(sku);
  await db
    .update(s.inventory)
    .set({ onHand, reserved: 0 })
    .where(eq(s.inventory.variantId, piece));
  const bagId = await bag.createBag(
    db,
    { userId: null, tokenHash: `t-${Math.random()}` },
    "en",
    "ILS",
  );
  await bag.addToBag(db, bagId, piece, quantity);
  const view = await bag.viewBag(db, bagId, "en", "ILS");
  const { options } = await deliveryOptions(
    db,
    { countryCode: "IL" },
    view,
    "en",
  );
  const placed = await placeOrder(db, {
    cartId: bagId,
    view,
    email: "dana@example.com",
    address,
    method: options[0]!,
    userId: null,
    locale: "en",
    tax: noTax(view),
    incoterm: null,
  });
  return { piece, bagId, view, method: options[0]!, placed };
}

async function pay(
  placed: { orderId: string; accessToken: string },
  resolve: Resolver,
) {
  return beginPayment(
    db,
    {
      orderId: placed.orderId,
      provider: "stripe",
      mode: "test",
      locale: "en",
      baseUrl: "https://shop.test",
      accessToken: placed.accessToken,
      maxInstallments: 1,
      deliveryLabel: "Standard",
    },
    resolve,
  );
}

const loadOrder = async (id: string) =>
  (await db.select().from(s.orders).where(eq(s.orders.id, id)))[0]!;
const loadPayment = async (id: string) =>
  (await db.select().from(s.payments).where(eq(s.payments.id, id)))[0]!;

function webhook(body: object, query = "") {
  return {
    headers: new Headers(),
    rawBody: JSON.stringify(body),
    query: new URLSearchParams(query),
  };
}

describe("placing an order", () => {
  it("sends the customer only to a secure payment page", async () => {
    const { placed } = await order("LX-RG-001-GOLDVE-52");
    const { state, resolve } = fakeProvider();
    for (const page of ["javascript:alert(1)", "http://provider.test/pay"]) {
      state.page = page;
      await expect(pay(placed, resolve)).rejects.toThrow(/https/);
    }
    const tries = await db
      .select({ status: s.payments.status, code: s.payments.failureCode })
      .from(s.payments)
      .where(eq(s.payments.orderId, placed.orderId));
    expect(tries).toEqual([
      { status: "failed", code: "start_failed" },
      { status: "failed", code: "start_failed" },
    ]);
    state.page = undefined;
    const started = await pay(placed, resolve);
    expect(started.url).toMatch(/^https:\/\/provider\.test\/pay\//);
  });

  it("holds the pieces while the customer pays, so no one else can take them", async () => {
    const { piece, placed } = await order("LX-RG-001-GOLDVE-52", 1, 1);
    expect(await stockOf(piece)).toEqual({ onHand: 1, reserved: 1 });
    const order2 = await loadOrder(placed.orderId);
    expect(order2).toMatchObject({
      status: "pending_payment",
      paymentStatus: "unpaid",
    });
    expect(order2.number).toMatch(/^LX-[2-9A-HJ-NP-Z]{6}$/);
    // A second bag cannot hold the same last piece.
    const other = await bag.createBag(
      db,
      { userId: null, tokenHash: "t-other" },
      "en",
      "ILS",
    );
    await db
      .insert(s.cartItems)
      .values({ cartId: other, variantId: piece, quantity: 1 });
    const view = await bag.viewBag(db, other, "en", "ILS");
    const { options } = await deliveryOptions(
      db,
      { countryCode: "IL" },
      view,
      "en",
    );
    await expect(
      placeOrder(db, {
        cartId: other,
        view: {
          ...view,
          lines: view.lines.map((line) => ({ ...line, status: "ok" as const })),
        },
        email: "x@example.com",
        address,
        method: options[0]!,
        userId: null,
        locale: "en",
        tax: noTax(view),
        incoterm: null,
      }),
    ).rejects.toBeInstanceOf(OutOfStock);
  });

  it("reuses the unpaid order when the same bag pays again, and never holds stock twice", async () => {
    const first = await order("LX-RG-001-GOLDVE-54", 1, 3);
    const again = await placeOrder(db, {
      cartId: first.bagId,
      view: first.view,
      email: "dana@example.com",
      address,
      method: first.method,
      userId: null,
      locale: "en",
      tax: noTax(first.view),
      incoterm: null,
    });
    expect(again.orderId).toBe(first.placed.orderId);
    expect(again.reused).toBe(true);
    expect(await stockOf(first.piece)).toEqual({ onHand: 3, reserved: 1 });
    // A changed address makes a new order and lets the old one go.
    const changed = await placeOrder(db, {
      cartId: first.bagId,
      view: first.view,
      email: "dana@example.com",
      address: { ...address, line1: "Dizengoff 5" },
      method: first.method,
      userId: null,
      locale: "en",
      tax: noTax(first.view),
      incoterm: null,
    });
    expect(changed.orderId).not.toBe(first.placed.orderId);
    expect(changed.replacedOrderIds).toEqual([first.placed.orderId]);
    expect((await loadOrder(first.placed.orderId)).status).toBe("cancelled");
    expect(await stockOf(first.piece)).toEqual({ onHand: 3, reserved: 1 });
  });

  it("shows an order only to its owner, its link or its bag", async () => {
    const { placed, bagId } = await order("LX-RG-001-GOLDVE-56");
    const row = await loadOrder(placed.orderId);
    const nobody = { userId: null, accessToken: null, cartId: null };
    expect(canView(row, nobody)).toBe(false);
    expect(canView(row, { ...nobody, accessToken: placed.accessToken })).toBe(
      true,
    );
    expect(canView(row, { ...nobody, accessToken: "guess" })).toBe(false);
    expect(canView(row, { ...nobody, cartId: bagId })).toBe(true);
  });
});

describe("taking payment", () => {
  it("never marks an order paid without a captured payment of its total (database rule)", async () => {
    const { placed } = await order("LX-RG-001-GOLDVE-56");
    await expect(
      db
        .update(s.orders)
        .set({ paymentStatus: "paid" })
        .where(eq(s.orders.id, placed.orderId)),
    ).rejects.toThrow();
  });

  it("a return from the payment page alone changes nothing", async () => {
    const fake = fakeProvider();
    const { placed } = await order("LX-RG-001-GOLDVE-50");
    const started = await pay(placed, fake.resolve);
    expect(started.kind).toBe("redirect");
    fake.state.next = { status: "pending" };
    expect(await refreshPayment(db, started.paymentId, fake.resolve)).toBe(
      "pending",
    );
    expect((await loadOrder(placed.orderId)).paymentStatus).toBe("unpaid");
  });

  it("a confirmed payment marks the order paid, sells the pieces and empties the bag, once", async () => {
    const fake = fakeProvider();
    const { placed, piece, bagId } = await order("LX-RG-001-SILVER-52", 2, 4);
    const started = await pay(placed, fake.resolve);
    const paid: string[] = [];
    const message = {
      id: "evt_paid_1",
      paymentId: started.paymentId,
      signed: true,
      verdict: {
        status: "captured",
        amountMinor: placed.totalMinor,
        currency: "ILS",
        reference: started.paymentId,
        cardLast4: "4242",
      },
    };
    const first = await handleWebhook(
      db,
      "stripe",
      "test",
      webhook(message),
      fake.resolve,
      async (id) => {
        paid.push(id);
      },
    );
    expect(first.status).toBe(200);
    const row = await loadOrder(placed.orderId);
    expect(row).toMatchObject({ status: "paid", paymentStatus: "paid" });
    expect(row.paidAt).not.toBeNull();
    expect(await stockOf(piece)).toEqual({ onHand: 2, reserved: 0 });
    expect(
      await db.select().from(s.cartItems).where(eq(s.cartItems.cartId, bagId)),
    ).toEqual([]);
    expect(paid).toEqual([placed.orderId]);

    // The same event delivered again (a retry or a replay) is answered and changes nothing.
    const repeat = await handleWebhook(
      db,
      "stripe",
      "test",
      webhook(message),
      fake.resolve,
      async (id) => {
        paid.push(id);
      },
    );
    expect(repeat).toEqual({ status: 200, body: "duplicate" });
    expect(paid).toHaveLength(1);
    expect(await stockOf(piece)).toEqual({ onHand: 2, reserved: 0 });
    const captures = await db
      .select()
      .from(s.paymentEvents)
      .where(
        and(
          eq(s.paymentEvents.paymentId, started.paymentId),
          eq(s.paymentEvents.type, "captured"),
        ),
      );
    expect(captures).toHaveLength(1);
  });

  it("does not believe a payment of the wrong amount or currency", async () => {
    const fake = fakeProvider();
    const { placed } = await order("LX-RG-001-GOLDVE-50", 1, 4);
    const started = await pay(placed, fake.resolve);
    await handleWebhook(
      db,
      "stripe",
      "test",
      webhook({
        id: "evt_short",
        paymentId: started.paymentId,
        signed: true,
        verdict: {
          status: "captured",
          amountMinor: placed.totalMinor - 100,
          currency: "ILS",
        },
      }),
      fake.resolve,
    );
    expect(await loadPayment(started.paymentId)).toMatchObject({
      status: "failed",
      failureCode: "amount_mismatch",
    });
    expect((await loadOrder(placed.orderId)).paymentStatus).toBe("unpaid");

    const retry = await pay(placed, fake.resolve);
    await settle(
      db,
      retry.paymentId,
      {
        status: "captured",
        amountMinor: placed.totalMinor,
        currency: "USD",
      },
      "webhook",
    );
    expect((await loadPayment(retry.paymentId)).status).toBe("failed");
  });

  it("refuses an unsigned callback without the payment's secret key, and asks the provider", async () => {
    const fake = fakeProvider();
    const { placed } = await order("LX-RG-001-SILVER-56", 1, 4);
    const started = await pay(placed, fake.resolve);
    const body = { id: "cb_1", paymentId: started.paymentId, signed: false };
    expect(
      (
        await handleWebhook(
          db,
          "stripe",
          "test",
          webhook(body, "k=wrong"),
          fake.resolve,
        )
      ).status,
    ).toBe(401);

    // With the right key the message is only a nudge: the provider's own answer decides.
    const payment = await loadPayment(started.paymentId);
    const key = "known-key";
    await db
      .update(s.payments)
      .set({ callbackKeyHash: sha256(key) })
      .where(eq(s.payments.id, payment.id));
    fake.state.next = { status: "pending" };
    expect(
      (
        await handleWebhook(
          db,
          "stripe",
          "test",
          webhook({ ...body, id: "cb_2" }, `k=${key}`),
          fake.resolve,
        )
      ).status,
    ).toBe(200);
    expect((await loadOrder(placed.orderId)).paymentStatus).toBe("unpaid");
    fake.state.next = {
      status: "captured",
      amountMinor: placed.totalMinor,
      currency: "ILS",
    };
    await handleWebhook(
      db,
      "stripe",
      "test",
      webhook({ ...body, id: "cb_3" }, `k=${key}`),
      fake.resolve,
    );
    expect((await loadOrder(placed.orderId)).paymentStatus).toBe("paid");
  });

  it("ignores events meant for the other mode", async () => {
    const fake = fakeProvider();
    const { placed } = await order("LX-RG-001-GOLDVE-56", 1, 4);
    const started = await pay(placed, fake.resolve);
    const result = await handleWebhook(
      db,
      "stripe",
      "live",
      webhook({
        id: "evt_live",
        paymentId: started.paymentId,
        signed: true,
        verdict: {
          status: "captured",
          amountMinor: placed.totalMinor,
          currency: "ILS",
        },
      }),
      fake.resolve,
    );
    expect(result.body).toBe("other mode");
    expect((await loadOrder(placed.orderId)).paymentStatus).toBe("unpaid");
  });

  it("records a declined payment and lets the customer try again", async () => {
    const fake = fakeProvider();
    const { placed } = await order("LX-RG-001-GOLDVE-50", 1, 4);
    const started = await pay(placed, fake.resolve);
    await settle(
      db,
      started.paymentId,
      { status: "failed", failureCode: "card_declined" },
      "webhook",
    );
    expect((await loadPayment(started.paymentId)).status).toBe("failed");
    const retry = await pay(placed, fake.resolve);
    expect((await loadPayment(retry.paymentId)).attempt).toBe(2);
  });

  it("a new attempt stops the earlier unfinished one", async () => {
    const fake = fakeProvider();
    const { placed } = await order("LX-RG-001-GOLDVE-56", 1, 4);
    const first = await pay(placed, fake.resolve);
    await pay(placed, fake.resolve);
    expect((await loadPayment(first.paymentId)).status).toBe("cancelled");
  });
});

describe("refunds", () => {
  it("gives back part, then the rest, never more than was taken", async () => {
    const fake = fakeProvider();
    const { placed } = await order("LX-RG-001-SILVER-54", 1, 4);
    const started = await pay(placed, fake.resolve);
    await settle(
      db,
      started.paymentId,
      {
        status: "captured",
        amountMinor: placed.totalMinor,
        currency: "ILS",
      },
      "webhook",
    );
    const part = 1000;
    expect(
      (
        await refundPayment(
          db,
          {
            paymentId: started.paymentId,
            amountMinor: part,
            reason: "test",
            actorUserId: null,
          },
          fake.resolve,
        )
      ).status,
    ).toBe("succeeded");
    expect(await loadPayment(started.paymentId)).toMatchObject({
      status: "partially_refunded",
      refundedMinor: part,
    });
    expect((await loadOrder(placed.orderId)).paymentStatus).toBe(
      "partially_refunded",
    );
    await expect(
      refundPayment(
        db,
        {
          paymentId: started.paymentId,
          amountMinor: placed.totalMinor,
          reason: "too much",
          actorUserId: null,
        },
        fake.resolve,
      ),
    ).rejects.toBeInstanceOf(RefundRefused);
    await refundPayment(
      db,
      {
        paymentId: started.paymentId,
        amountMinor: placed.totalMinor - part,
        reason: "rest",
        actorUserId: null,
      },
      fake.resolve,
    );
    expect((await loadPayment(started.paymentId)).status).toBe("refunded");
    expect((await loadOrder(placed.orderId)).paymentStatus).toBe("refunded");
    expect(fake.state.refunds).toEqual([part, placed.totalMinor - part]);
  });

  it("refuses to refund a payment that was never taken", async () => {
    const fake = fakeProvider();
    const { placed } = await order("LX-RG-001-GOLDVE-56", 1, 4);
    const started = await pay(placed, fake.resolve);
    await expect(
      refundPayment(
        db,
        {
          paymentId: started.paymentId,
          amountMinor: 100,
          reason: "x",
          actorUserId: null,
        },
        fake.resolve,
      ),
    ).rejects.toBeInstanceOf(RefundRefused);
  });
});

describe("unpaid orders", () => {
  it("expire after their time and let the pieces go back on sale", async () => {
    const fake = fakeProvider();
    const { placed, piece } = await order("LX-RG-001-SILVER-50", 1, 2);
    const started = await pay(placed, fake.resolve);
    expect(await stockOf(piece)).toEqual({ onHand: 2, reserved: 1 });
    await db
      .update(s.orders)
      .set({ paymentExpiresAt: new Date(Date.now() - 60_000) })
      .where(eq(s.orders.id, placed.orderId));
    fake.state.next = { status: "pending" };
    expect(await expireOrders(db, fake.resolve)).toBeGreaterThanOrEqual(1);
    expect((await loadOrder(placed.orderId)).status).toBe("expired");
    expect((await loadPayment(started.paymentId)).status).toBe("expired");
    expect(await stockOf(piece)).toEqual({ onHand: 2, reserved: 0 });
  });

  it("a payment that arrives late still counts when the pieces are there", async () => {
    const fake = fakeProvider();
    const { placed, piece } = await order("LX-RG-001-GOLDVE-54", 1, 2);
    const started = await pay(placed, fake.resolve);
    await db
      .update(s.orders)
      .set({ paymentExpiresAt: new Date(Date.now() - 60_000) })
      .where(eq(s.orders.id, placed.orderId));
    await expireOrders(db, fake.resolve);
    const result = await settle(
      db,
      started.paymentId,
      {
        status: "captured",
        amountMinor: placed.totalMinor,
        currency: "ILS",
      },
      "webhook",
    );
    expect(result.orderPaid).toBe(true);
    expect((await loadOrder(placed.orderId)).status).toBe("paid");
    expect(await stockOf(piece)).toEqual({ onHand: 1, reserved: 0 });
  });
});

describe("which providers customers see", () => {
  it("only providers switched on, with keys, for the order's currency", async () => {
    const order = {
      currency: "ILS" as const,
      countryCode: "IL",
      phone: "+972501234567",
      customerName: "Dana Levi",
    };
    expect(await availableProviders(db, order, "test")).toEqual([]);
    await setProviderEnabled(db, "grow", "test", true);
    // Switched on, but no keys on this machine: still hidden.
    expect(await availableProviders(db, order, "test")).toEqual([]);
    const states = await providerStates(db, "test", {
      GROW_TEST_USER_ID: "u",
      GROW_TEST_PAGE_CODE: "p",
    });
    const grow = states.find((state) => state.code === "grow");
    expect(grow).toMatchObject({
      enabled: true,
      configured: true,
      currencies: ["ILS"],
    });
    await setProviderEnabled(db, "grow", "test", false);
  });
});
