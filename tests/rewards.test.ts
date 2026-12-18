import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectPglite, type Connection } from "@/db/connect";
import * as s from "@/db/schema";
import { seedDemoCatalog } from "@/db/seed/demo";
import { seedDemoShipping } from "@/db/seed/demo-shipping";
import { seedReferenceData } from "@/db/seed/reference";
import * as bag from "@/lib/bag/core";
import {
  bagDiscount,
  bagTax,
  deliveryOptions,
  quote,
  readDraft,
  saveDraft,
} from "@/lib/checkout/core";
import { spread } from "@/lib/marketing/discounts";
import { splitPaid } from "@/lib/money/split";
import {
  adjustPoints,
  checkCouponDraft,
  couponState,
  endFlashSale,
  flashSaleState,
  listFlashSales,
  percentToBps,
  RewardsRefused,
  salePrice,
  saveCoupon,
  saveLoyalty,
  startFlashSale,
  type CouponDraft,
} from "@/lib/admin/rewards";
import { REFERRAL_CODE } from "@/lib/marketing/referral-link";
import {
  addPoints,
  attachReferral,
  pointsHistory,
  referralCodeFor,
  rewardPaidOrder,
  rewardSweep,
  settleRefundPoints,
} from "@/lib/marketing/loyalty";
import {
  LOYALTY_KEY,
  loyaltyOff,
  loyaltySettings,
  pointsEarned,
  pointsValueBase,
} from "@/lib/marketing/loyalty-settings";
import { placeOrder } from "@/lib/orders/core";
import {
  beginPayment,
  expireOrders,
  handleWebhook,
  refundPayment,
  type Resolver,
} from "@/lib/payments/core";
import type { PaymentAdapter, Verdict } from "@/lib/payments/types";
import { writeSetting } from "@/lib/tax/settings";

// ---------------------------------------------------------------- arithmetic (no database)

describe("spreading a discount", () => {
  it("adds up exactly and follows the line amounts", () => {
    expect(spread(1000, [3000, 1000])).toEqual([750, 250]);
    const odd = spread(100, [3333, 3333, 3334]);
    expect(odd.reduce((a, b) => a + b, 0)).toBe(100);
    expect(spread(5000, [1000, 2000])).toEqual([1000, 2000]);
    expect(spread(0, [100])).toEqual([0]);
    expect(spread(10, [0, 0])).toEqual([0, 0]);
  });

  it("invoices discounted units at what was paid, to the cent", () => {
    expect(splitPaid(1000, 2)).toEqual([{ quantity: 2, unitMinor: 500 }]);
    expect(splitPaid(1001, 2)).toEqual([
      { quantity: 1, unitMinor: 500 },
      { quantity: 1, unitMinor: 501 },
    ]);
    const parts = splitPaid(9998, 3);
    expect(parts.reduce((sum, p) => sum + p.quantity * p.unitMinor, 0)).toBe(
      9998,
    );
    expect(splitPaid(77, 1)).toEqual([{ quantity: 1, unitMinor: 77 }]);
  });

  it("turns points into money and money into points", () => {
    expect(pointsValueBase(100, { valuePer100Minor: 500 })).toBe(500);
    expect(pointsValueBase(150, { valuePer100Minor: 500 })).toBe(750);
    expect(pointsEarned(39000, { pointsPerUnit: 1 })).toBe(390);
    expect(pointsEarned(39050, { pointsPerUnit: 2 })).toBe(781);
  });
});

// ---------------------------------------------------------------- the money path (database)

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

async function variantId(sku: string) {
  const [row] = await db
    .select({ id: s.productVariants.id })
    .from(s.productVariants)
    .where(eq(s.productVariants.sku, sku));
  if (!row) throw new Error(`no variant ${sku}`);
  await db
    .update(s.inventory)
    .set({ onHand: 50, reserved: 0 })
    .where(eq(s.inventory.variantId, row.id));
  return row.id;
}

async function customer(email: string) {
  const [user] = await db
    .insert(s.users)
    .values({ email, name: "Dana Levi", emailVerified: true })
    .returning({ id: s.users.id });
  await db.insert(s.customerProfiles).values({ userId: user!.id });
  return user!.id;
}

const startedWith: Parameters<PaymentAdapter["start"]>[0][] = [];

function fakeProvider() {
  const adapter: PaymentAdapter = {
    code: "stripe",
    async start(started) {
      startedWith.push(started);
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
    async refund() {
      return { status: "succeeded", providerRefundId: `re_${Math.random()}` };
    },
  };
  const resolve: Resolver = (code) => (code === "stripe" ? adapter : null);
  return resolve;
}

/** A bag with `quantity` of a ring, priced in shekels, delivered in Israel. */
async function checkoutFor(input: {
  quantity?: number;
  code?: string | null;
  points?: number;
  userId?: string | null;
  email?: string;
}) {
  const piece = await variantId("LX-RG-001-SILVER-54");
  // A signed-in customer has one open bag: the last one is done with.
  if (input.userId)
    await db
      .update(s.carts)
      .set({ status: "abandoned" })
      .where(
        and(eq(s.carts.userId, input.userId), eq(s.carts.status, "active")),
      );
  const bagId = await bag.createBag(
    db,
    { userId: input.userId ?? null, tokenHash: `t-${Math.random()}` },
    "en",
    "ILS",
  );
  await bag.addToBag(db, bagId, piece, input.quantity ?? 1);
  await saveDraft(db, bagId, {
    couponCode: input.code ?? null,
    pointsToUse: input.points ?? 0,
  });
  const view = await bag.viewBag(db, bagId, "en", "ILS");
  const { options } = await deliveryOptions(
    db,
    { countryCode: "IL" },
    view,
    "en",
  );
  const method = options[0]!;
  const draft = await readDraft(db, bagId);
  const email = input.email ?? "dana@example.com";
  const discount = await bagDiscount(
    db,
    view,
    draft,
    { userId: input.userId ?? null, email },
    method,
  );
  const tax = await bagTax(db, view, "IL", method, discount);
  const totals = quote(view, method, tax, discount);
  return { bagId, view, method, discount, tax, totals, email };
}

async function place(
  c: Awaited<ReturnType<typeof checkoutFor>>,
  userId: string | null = null,
) {
  return placeOrder(db, {
    cartId: c.bagId,
    view: c.view,
    email: c.email,
    address: {
      fullName: "Dana Levi",
      line1: "Herzl 1",
      city: "Tel Aviv",
      countryCode: "IL",
      phone: "+972501234567",
    },
    method: c.method,
    userId,
    locale: "en",
    tax: c.tax,
    incoterm: null,
    discount: c.discount,
  });
}

async function pay(orderId: string, accessToken: string, totalMinor: number) {
  const resolve = fakeProvider();
  const started = await beginPayment(
    db,
    {
      orderId,
      provider: "stripe",
      mode: "test",
      locale: "en",
      baseUrl: "https://shop.test",
      accessToken,
      maxInstallments: 1,
      deliveryLabel: "Standard",
    },
    resolve,
  );
  await handleWebhook(
    db,
    "stripe",
    "test",
    {
      headers: new Headers(),
      query: new URLSearchParams(),
      rawBody: JSON.stringify({
        id: `evt_${orderId}`,
        paymentId: started.paymentId,
        verdict: {
          status: "captured",
          amountMinor: totalMinor,
          currency: "ILS",
          reference: started.paymentId,
          cardBrand: "visa",
          cardLast4: "4242",
        },
      }),
    },
    resolve,
  );
  return { paymentId: started.paymentId, resolve };
}

async function order(id: string) {
  const [row] = await db.select().from(s.orders).where(eq(s.orders.id, id));
  return row!;
}

async function coupon(
  values: Partial<typeof s.coupons.$inferInsert> & {
    code: string;
    kind: "percent" | "fixed" | "free_shipping";
  },
) {
  const [row] = await db.insert(s.coupons).values(values).returning();
  return row!;
}

async function balance(userId: string) {
  const [row] = await db
    .select({ points: s.customerProfiles.loyaltyPoints })
    .from(s.customerProfiles)
    .where(eq(s.customerProfiles.userId, userId));
  return row?.points ?? 0;
}

describe("coupons", () => {
  it("take a percentage off the pieces, taxed on what is paid, on the order and its items", async () => {
    await coupon({ code: "SPRING10", kind: "percent", percentBps: 1000 });
    const c = await checkoutFor({ quantity: 2, code: "spring10" });
    expect(c.discount.coupon?.code).toBe("SPRING10");
    const expected = Math.floor(c.view.subtotalMinor / 10);
    expect(c.discount.discountMinor).toBe(expected);
    expect(c.totals.totalMinor).toBe(
      c.view.subtotalMinor - expected + c.method.priceMinor + c.tax.addedMinor,
    );
    const placed = await place(c);
    const saved = await order(placed.orderId);
    expect(saved.discountMinor).toBe(expected);
    expect(saved.couponCode).toBe("SPRING10");
    expect(saved.totalMinor).toBe(c.totals.totalMinor);
    const items = await db
      .select()
      .from(s.orderItems)
      .where(eq(s.orderItems.orderId, placed.orderId));
    expect(items.reduce((sum, i) => sum + i.discountMinor, 0)).toBe(expected);
    expect(items[0]!.totalMinor).toBe(
      items[0]!.unitPriceMinor * items[0]!.quantity - items[0]!.discountMinor,
    );
    const [used] = await db
      .select()
      .from(s.coupons)
      .where(eq(s.coupons.code, "SPRING10"));
    expect(used!.redeemedCount).toBe(1);
    // The payment page lists the pieces at what is paid: its lines add up to the charge.
    await pay(placed.orderId, placed.accessToken, placed.totalMinor);
    const sent = startedWith.at(-1)!;
    const lines =
      sent.order.items.reduce((sum, i) => sum + i.unitMinor * i.quantity, 0) +
      sent.order.deliveryMinor +
      sent.order.addedTaxMinor;
    expect(lines).toBe(sent.amountMinor);
    expect(sent.amountMinor).toBe(c.totals.totalMinor);
    expect((await order(placed.orderId)).status).toBe("paid");
  });

  it("refuse a code that ended, is not yet on, is used up, or needs more in the bag", async () => {
    const hourAgo = new Date(Date.now() - 3_600_000);
    const later = new Date(Date.now() + 3_600_000);
    await coupon({
      code: "OLDCODE",
      kind: "percent",
      percentBps: 500,
      startsAt: new Date(Date.now() - 7_200_000),
      endsAt: hourAgo,
    });
    await coupon({
      code: "SOONCODE",
      kind: "percent",
      percentBps: 500,
      startsAt: later,
    });
    await coupon({
      code: "BIGBAG",
      kind: "fixed",
      amountMinor: 5000,
      currencyCode: "ILS",
      minSubtotalMinor: 10_000_000,
    });
    await coupon({
      code: "ONEUSE",
      kind: "percent",
      percentBps: 500,
      maxRedemptions: 1,
      maxPerCustomer: 5,
    });
    expect(
      (await checkoutFor({ code: "OLDCODE" })).discount.couponProblem,
    ).toBe("ended");
    expect(
      (await checkoutFor({ code: "SOONCODE" })).discount.couponProblem,
    ).toBe("notYet");
    const big = await checkoutFor({ code: "BIGBAG" });
    expect(big.discount.couponProblem).toBe("minimum");
    expect(big.discount.minimumMinor).toBe(10_000_000);
    expect((await checkoutFor({ code: "NOSUCH" })).discount.couponProblem).toBe(
      "unknown",
    );
    const first = await checkoutFor({
      code: "ONEUSE",
      email: "first@example.com",
    });
    await place(first);
    const second = await checkoutFor({
      code: "ONEUSE",
      email: "second@example.com",
    });
    expect(second.discount.couponProblem).toBe("usedUp");
  });

  it("allow each customer their number of uses, and give a use back when an order is never paid", async () => {
    await coupon({
      code: "WELCOME",
      kind: "fixed",
      amountMinor: 5000,
      currencyCode: "ILS",
    });
    const first = await checkoutFor({
      code: "WELCOME",
      email: "once@example.com",
    });
    expect(first.discount.discountMinor).toBe(5000);
    const placed = await place(first);
    // The same bag may try again (a new payment attempt): its own unpaid order does not count.
    expect(
      (await checkoutFor({ code: "WELCOME", email: "once@example.com" }))
        .discount.couponProblem,
    ).toBe("usedByYou");
    // Time passes and the order is never paid: the use comes back.
    await db
      .update(s.orders)
      .set({ paymentExpiresAt: new Date(Date.now() - 60_000) })
      .where(eq(s.orders.id, placed.orderId));
    await expireOrders(db, fakeProvider());
    expect((await order(placed.orderId)).status).toBe("expired");
    const [row] = await db
      .select()
      .from(s.coupons)
      .where(eq(s.coupons.code, "WELCOME"));
    expect(row!.redeemedCount).toBe(0);
    expect(
      (await checkoutFor({ code: "WELCOME", email: "once@example.com" }))
        .discount.coupon?.code,
    ).toBe("WELCOME");
  });

  it("make delivery free with a free-delivery code, and say what it saved", async () => {
    await coupon({ code: "SHIPFREE", kind: "free_shipping" });
    const c = await checkoutFor({ code: "SHIPFREE" });
    expect(c.discount.freeShipping).toBe(true);
    expect(c.totals.deliveryMinor).toBe(0);
    expect(c.totals.deliveryDiscountMinor).toBe(c.method.priceMinor);
    const placed = await place(c);
    const saved = await order(placed.orderId);
    expect(saved.shippingMinor).toBe(0);
    expect(saved.shippingDiscountMinor).toBe(c.method.priceMinor);
    expect(saved.discountMinor).toBe(0);
  });

  it("leave sale pieces out when told to", async () => {
    await coupon({
      code: "FULLPRICE",
      kind: "percent",
      percentBps: 2000,
      appliesTo: { excludeSaleItems: true },
    });
    const piece = await variantId("LX-RG-001-SILVER-54");
    await db
      .update(s.variantPrices)
      .set({ salePriceMinor: 1000 })
      .where(eq(s.variantPrices.variantId, piece));
    try {
      expect(
        (await checkoutFor({ code: "FULLPRICE" })).discount.couponProblem,
      ).toBe("nothingEligible");
    } finally {
      await db
        .update(s.variantPrices)
        .set({ salePriceMinor: null })
        .where(eq(s.variantPrices.variantId, piece));
    }
  });
});

describe("loyalty points", () => {
  it("pay for part of an order, come back if it is not paid, and are earned once it is", async () => {
    await writeSetting(
      db,
      LOYALTY_KEY,
      {
        ...loyaltyOff,
        enabled: true,
        pointsPerUnit: 1,
        valuePer100Minor: 500,
        minRedeem: 100,
        maxSharePercent: 50,
      },
      null,
    );
    const userId = await customer("points@example.com");
    await addPoints(db, {
      userId,
      points: 1_000_000,
      reason: "staff_adjustment",
      note: "test",
    });
    // Far more points than allowed: only half the pieces can be paid with them.
    const c = await checkoutFor({
      points: 1_000_000,
      userId,
      email: "points@example.com",
    });
    const half = Math.floor(c.view.subtotalMinor / 2);
    expect(c.discount.points.valueMinor).toBeLessThanOrEqual(half);
    expect(c.discount.points.valueMinor).toBe(
      pointsValueBase(c.discount.points.used, { valuePer100Minor: 500 }),
    );
    const placed = await place(c, userId);
    const saved = await order(placed.orderId);
    expect(saved.pointsUsed).toBe(c.discount.points.used);
    expect(await balance(userId)).toBe(1_000_000 - c.discount.points.used);
    // Not paid in time: the points come back.
    await db
      .update(s.orders)
      .set({ paymentExpiresAt: new Date(Date.now() - 60_000) })
      .where(eq(s.orders.id, placed.orderId));
    await expireOrders(db, fakeProvider());
    expect(await balance(userId)).toBe(1_000_000);

    // A paid order earns points on what was paid for the pieces.
    const plain = await checkoutFor({ userId, email: "points@example.com" });
    const paidOrder = await place(plain, userId);
    await pay(paidOrder.orderId, paidOrder.accessToken, paidOrder.totalMinor);
    const outcome = await rewardPaidOrder(db, paidOrder.orderId);
    const earned = pointsEarned(plain.view.subtotalMinor, { pointsPerUnit: 1 });
    expect(outcome.earned).toBe(earned);
    // Twice changes nothing.
    expect((await rewardPaidOrder(db, paidOrder.orderId)).earned).toBe(0);
    expect(await balance(userId)).toBe(1_000_000 + earned);
    const history = await pointsHistory(db, userId);
    expect(history.map((h) => h.reason)).toContain("order_earned");
  });

  it("are taken back in proportion when money is refunded", async () => {
    const userId = await customer("refund-points@example.com");
    const c = await checkoutFor({ userId, email: "refund-points@example.com" });
    const placed = await place(c, userId);
    const { paymentId, resolve } = await pay(
      placed.orderId,
      placed.accessToken,
      placed.totalMinor,
    );
    await rewardPaidOrder(db, placed.orderId);
    const earned = await balance(userId);
    expect(earned).toBeGreaterThan(0);
    const half = Math.floor(placed.totalMinor / 2);
    const refund = await refundPayment(
      db,
      { paymentId, amountMinor: half, reason: "test", actorUserId: null },
      resolve,
    );
    expect(refund.status).toBe("succeeded");
    await settleRefundPoints(db, refund.refundId);
    await settleRefundPoints(db, refund.refundId);
    const left = await balance(userId);
    expect(left).toBe(earned - Math.round(earned * (half / placed.totalMinor)));
  });

  it("never take a balance below zero", async () => {
    const userId = await customer("zero@example.com");
    await addPoints(db, { userId, points: 50, reason: "staff_adjustment" });
    expect(
      await addPoints(db, { userId, points: -80, reason: "staff_adjustment" }),
    ).toBe(-50);
    expect(await balance(userId)).toBe(0);
  });
});

describe("referrals", () => {
  it("reward both friends once, on the new customer's first paid order", async () => {
    await writeSetting(
      db,
      LOYALTY_KEY,
      {
        ...loyaltyOff,
        enabled: false,
        referralsEnabled: true,
        referrerPoints: 200,
        refereePoints: 100,
      },
      null,
    );
    const referrer = await customer("referrer@example.com");
    const code = await referralCodeFor(db, referrer);
    expect(code).toMatch(REFERRAL_CODE);
    expect(await referralCodeFor(db, referrer)).toBe(code);
    expect(await attachReferral(db, referrer, code)).toBe(false);
    const friend = await customer("friend@example.com");
    expect(await attachReferral(db, friend, code.toLowerCase())).toBe(true);
    expect(await attachReferral(db, friend, code)).toBe(false);
    const c = await checkoutFor({
      userId: friend,
      email: "friend@example.com",
    });
    const placed = await place(c, friend);
    await pay(placed.orderId, placed.accessToken, placed.totalMinor);
    expect((await rewardPaidOrder(db, placed.orderId)).referral).toBe(true);
    expect(await balance(referrer)).toBe(200);
    expect(await balance(friend)).toBe(100);
    // A second order rewards nobody again.
    const again = await checkoutFor({
      userId: friend,
      email: "friend@example.com",
    });
    const second = await place(again, friend);
    await pay(second.orderId, second.accessToken, second.totalMinor);
    expect((await rewardPaidOrder(db, second.orderId)).referral).toBe(false);
    expect(await balance(referrer)).toBe(200);
  });
});

describe("the panel", () => {
  const draft = (over: Partial<CouponDraft> = {}): CouponDraft => ({
    code: "summer-15",
    description: "",
    kind: "percent",
    percentBps: 1500,
    amountMinor: null,
    currencyCode: "ILS",
    minSubtotalMinor: null,
    maxRedemptions: null,
    maxPerCustomer: 1,
    categoryIds: [],
    productIds: [],
    excludeSaleItems: false,
    marketCodes: [],
    startsAt: null,
    endsAt: null,
    isActive: true,
    ...over,
  });

  it("reads percentages and checks a code's settings field by field", () => {
    expect(percentToBps("15")).toBe(1500);
    expect(percentToBps("12.5%")).toBe(1250);
    expect(percentToBps("0")).toBeNull();
    expect(percentToBps("101")).toBeNull();
    expect(checkCouponDraft(draft()).code).toBe("SUMMER-15");
    const refused = (over: Partial<CouponDraft>) => {
      try {
        checkCouponDraft(draft(over));
        return null;
      } catch (error) {
        return error instanceof RewardsRefused ? error.field : "other";
      }
    };
    expect(refused({ code: "a b" })).toBe("code");
    expect(refused({ percentBps: null })).toBe("percent");
    expect(refused({ kind: "fixed", amountMinor: null })).toBe("amount");
    expect(
      refused({ startsAt: new Date(2027, 1, 2), endsAt: new Date(2027, 1, 1) }),
    ).toBe("endsAt");
    // A free-delivery code keeps no percentage or amount.
    const free = checkCouponDraft(draft({ kind: "free_shipping" }));
    expect(free.percentBps).toBeNull();
    expect(free.currencyCode).toBeNull();
  });

  it("creates codes, refuses a second with the same letters, and keeps a used code's letters", async () => {
    const staff = await customer("staff-coupons@example.com");
    const id = await saveCoupon(db, null, draft(), staff);
    await expect(saveCoupon(db, null, draft(), staff)).rejects.toThrow(
      /already a code SUMMER-15/,
    );
    await db
      .update(s.coupons)
      .set({ redeemedCount: 2 })
      .where(eq(s.coupons.id, id));
    await expect(
      saveCoupon(db, id, draft({ code: "OTHER-15" }), staff),
    ).rejects.toThrow(/stay as they are/);
    await expect(
      saveCoupon(db, id, draft({ maxRedemptions: 1 }), staff),
    ).rejects.toThrow(/can't be lower/);
    await saveCoupon(
      db,
      id,
      draft({ maxRedemptions: 5, isActive: false }),
      staff,
    );
    const [row] = await db.select().from(s.coupons).where(eq(s.coupons.id, id));
    expect(row!.maxRedemptions).toBe(5);
    expect(couponState(row!)).toBe("off");
  });

  it("puts pieces on sale for a window, leaves their own sales alone, and takes it off again", async () => {
    expect(salePrice(49000, 2000, "ILS")).toBe(39200);
    expect(salePrice(12345, 1000, "EUR")).toBe(11100);
    expect(salePrice(150, 9000, "USD")).toBe(15);
    const staff = await customer("staff-sales@example.com");
    const piece = await variantId("LX-RG-001-SILVER-54");
    const [variant] = await db
      .select({ productId: s.productVariants.productId })
      .from(s.productVariants)
      .where(eq(s.productVariants.id, piece));
    const prices = await db
      .select()
      .from(s.variantPrices)
      .where(eq(s.variantPrices.variantId, piece));
    // One currency already has a sale of its own.
    const own = prices[0]!;
    await db
      .update(s.variantPrices)
      .set({ salePriceMinor: own.priceMinor - 100 })
      .where(
        and(
          eq(s.variantPrices.variantId, piece),
          eq(s.variantPrices.currencyCode, own.currencyCode),
        ),
      );
    const ends = new Date(Date.now() + 86_400_000);
    const sale = await startFlashSale(
      db,
      {
        title: "Weekend",
        percentBps: 2000,
        categoryIds: [],
        productIds: [variant!.productId],
        startsAt: null,
        endsAt: ends,
      },
      staff,
    );
    expect(sale.skipped).toBeGreaterThanOrEqual(1);
    expect(sale.prices).toBeGreaterThan(0);
    const after = await db
      .select()
      .from(s.variantPrices)
      .where(eq(s.variantPrices.variantId, piece));
    expect(
      after.find((p) => p.currencyCode === own.currencyCode)!.salePriceMinor,
    ).toBe(own.priceMinor - 100);
    const onSale = after.filter((p) => p.currencyCode !== own.currencyCode);
    for (const price of onSale) {
      expect(price.salePriceMinor).toBe(
        salePrice(price.priceMinor, 2000, price.currencyCode),
      );
      expect(price.saleEndsAt?.getTime()).toBe(ends.getTime());
    }
    const listed = await listFlashSales(db);
    expect(flashSaleState(listed[0]!)).toBe("on");
    expect(await endFlashSale(db, sale.id, staff)).toBe(sale.prices);
    const back = await db
      .select()
      .from(s.variantPrices)
      .where(eq(s.variantPrices.variantId, piece));
    expect(
      back.find((p) => p.currencyCode === own.currencyCode)!.salePriceMinor,
    ).toBe(own.priceMinor - 100);
    expect(
      back
        .filter((p) => p.currencyCode !== own.currencyCode)
        .every((p) => p.salePriceMinor === null),
    ).toBe(true);
    await expect(endFlashSale(db, sale.id, staff)).rejects.toThrow(
      /already ended/,
    );
    await db
      .update(s.variantPrices)
      .set({ salePriceMinor: null })
      .where(eq(s.variantPrices.variantId, piece));
  });

  it("starts the points clock when the programme is switched on, and lets staff adjust a balance", async () => {
    const staff = await customer("staff-points@example.com");
    const userId = await customer("early@example.com");
    await writeSetting(db, LOYALTY_KEY, loyaltyOff, null);
    // Paid while the programme was off.
    const c = await checkoutFor({ userId, email: "early@example.com" });
    const early = await place(c, userId);
    await pay(early.orderId, early.accessToken, early.totalMinor);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await saveLoyalty(db, { ...loyaltyOff, enabled: true }, staff);
    const on = await loyaltySettings(db);
    expect(on.enabledAt).toBeTruthy();
    expect((await rewardPaidOrder(db, early.orderId)).earned).toBe(0);
    expect(await rewardSweep(db)).toBe(0);
    // Saving again keeps the clock.
    await saveLoyalty(db, { ...on, minRedeem: 200 }, staff);
    expect((await loyaltySettings(db)).enabledAt).toBe(on.enabledAt);
    expect(
      await adjustPoints(db, { userId, points: 75, note: "Birthday" }, staff),
    ).toBe(75);
    await expect(
      adjustPoints(db, { userId, points: 10, note: "" }, staff),
    ).rejects.toThrow(/Say why/);
    expect(await balance(userId)).toBe(75);
    const [entry] = await pointsHistory(db, userId, 1);
    expect(entry!.note).toBe("Birthday");
  });
});
