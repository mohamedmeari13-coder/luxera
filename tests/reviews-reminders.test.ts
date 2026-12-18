import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectPglite, type Connection } from "@/db/connect";
import * as s from "@/db/schema";
import { seedDemoCatalog } from "@/db/seed/demo";
import { seedReferenceData } from "@/db/seed/reference";
import * as bag from "@/lib/bag/core";
import { saveDraft } from "@/lib/checkout/core";
import {
  BAG_REMINDER_KEY,
  listUnfinishedBags,
  queueBagReminders,
} from "@/lib/marketing/bag-reminders";
import {
  bagReminderAllowed,
  unsubscribe,
  unsubscribeTargetValid,
} from "@/lib/messages/consent";
import { signValue } from "@/lib/staff/secrets";
import {
  listReviews,
  moderateReview,
  orderArrived,
  productRatings,
  productReviews,
  reviewProblem,
  ReviewRefused,
  saveReview,
} from "@/lib/reviews/core";
import { writeSetting } from "@/lib/tax/settings";

let connection: Connection;
let db: Connection["db"];
let staffId: string;

beforeAll(async () => {
  connection = connectPglite();
  await connection.migrate();
  await seedReferenceData(connection.db);
  await seedDemoCatalog(connection.db);
  db = connection.db;
  const [staff] = await db
    .insert(s.users)
    .values({ email: "staff@example.com", name: "Staff", emailVerified: true })
    .returning({ id: s.users.id });
  staffId = staff!.id;
});

afterAll(async () => {
  await connection.close();
});

async function piece(sku = "LX-RG-001-SILVER-54") {
  const [row] = await db
    .select({
      id: s.productVariants.id,
      productId: s.productVariants.productId,
    })
    .from(s.productVariants)
    .where(eq(s.productVariants.sku, sku));
  if (!row) throw new Error(`no variant ${sku}`);
  await db
    .update(s.inventory)
    .set({ onHand: 50, reserved: 0 })
    .where(eq(s.inventory.variantId, row.id));
  return row;
}

let orderCount = 0;

/** An order line, written straight into the test database (the payment path has its own tests). */
async function orderLine(status: (typeof s.orderStatuses)[number]) {
  const variant = await piece();
  orderCount += 1;
  const [order] = await db
    .insert(s.orders)
    .values({
      number:
        `LX-RVW${String.fromCharCode(64 + orderCount)}${orderCount}`.slice(
          0,
          9,
        ),
      email: "dana@example.com",
      status,
      locale: "en",
      marketCode: "IL",
      currencyCode: "ILS",
      baseCurrencyCode: "ILS",
      pricesIncludeTax: true,
      subtotalMinor: 39000,
      shippingMinor: 0,
      taxMinor: 0,
      totalMinor: 39000,
      shippingAddress: {
        fullName: "Dana Levi",
        line1: "Herzl 1",
        city: "Tel Aviv",
        countryCode: "IL",
      },
    } as typeof s.orders.$inferInsert)
    .returning({ id: s.orders.id });
  const [line] = await db
    .insert(s.orderItems)
    .values({
      orderId: order!.id,
      productId: variant.productId,
      variantId: variant.id,
      sku: "LX-RG-001-SILVER-54",
      title: "Ring",
      quantity: 1,
      unitPriceMinor: 39000,
      totalMinor: 39000,
    } as typeof s.orderItems.$inferInsert)
    .returning({ id: s.orderItems.id });
  return { orderId: order!.id, itemId: line!.id, productId: variant.productId };
}

const good = {
  rating: 5,
  title: "Beautiful",
  body: "Wears every day, still shines.",
  authorName: "Dana L.",
};

describe("reviews", () => {
  it("checks what a shopper wrote", () => {
    expect(reviewProblem(good)).toBeNull();
    expect(reviewProblem({ ...good, rating: 0 })).toBe("rating");
    expect(reviewProblem({ ...good, rating: 4.5 })).toBe("rating");
    expect(reviewProblem({ ...good, body: "short" })).toBe("bodyShort");
    expect(reviewProblem({ ...good, body: "x".repeat(2001) })).toBe("bodyLong");
    expect(reviewProblem({ ...good, title: "x".repeat(121) })).toBe("title");
    expect(reviewProblem({ ...good, authorName: "" })).toBe("authorName");
    expect(orderArrived({ status: "shipped" })).toBe(false);
    expect(orderArrived({ status: "delivered" })).toBe(true);
    expect(orderArrived({ status: "completed" })).toBe(true);
  });

  it("takes a review only once the order arrived, and shows it only once approved", async () => {
    const early = await orderLine("shipped");
    await expect(
      saveReview(db, {
        orderId: early.orderId,
        orderItemId: early.itemId,
        userId: null,
        locale: "en",
        draft: good,
      }),
    ).rejects.toBeInstanceOf(ReviewRefused);

    const line = await orderLine("delivered");
    const first = await saveReview(db, {
      orderId: line.orderId,
      orderItemId: line.itemId,
      userId: null,
      locale: "he",
      draft: good,
    });
    expect(first.created).toBe(true);
    // Another order's line can't be passed off as this order's.
    await expect(
      saveReview(db, {
        orderId: early.orderId,
        orderItemId: line.itemId,
        userId: null,
        locale: "en",
        draft: good,
      }),
    ).rejects.toBeInstanceOf(ReviewRefused);

    expect(
      (await productRatings(db, [line.productId])).get(line.productId),
    ).toBe(undefined);
    await moderateReview(db, {
      reviewId: first.id,
      decision: "approved",
      reason: null,
      staffId,
    });
    expect(
      (await productRatings(db, [line.productId])).get(line.productId),
    ).toEqual({ average: 5, count: 1 });
    expect(await productReviews(db, line.productId)).toHaveLength(1);

    // Changing it sends it back to be read, and it leaves the page until then.
    const again = await saveReview(db, {
      orderId: line.orderId,
      orderItemId: line.itemId,
      userId: null,
      locale: "he",
      draft: { ...good, rating: 3 },
    });
    expect(again).toEqual({ id: first.id, created: false });
    expect(await productReviews(db, line.productId)).toHaveLength(0);

    await expect(
      moderateReview(db, {
        reviewId: first.id,
        decision: "rejected",
        reason: null,
        staffId,
      }),
    ).rejects.toBeInstanceOf(ReviewRefused);
    await moderateReview(db, {
      reviewId: first.id,
      decision: "rejected",
      reason: "Mentions another shop",
      staffId,
    });
    const listed = await listReviews(db, { status: "rejected" });
    expect(listed.rows[0]?.rejectionReason).toBe("Mentions another shop");
    expect(listed.counts.rejected).toBe(1);
    const [logged] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(s.auditLogs)
      .where(eq(s.auditLogs.entityId, first.id));
    expect(logged?.n).toBe(2);
  });

  it("averages several approved reviews", async () => {
    const a = await orderLine("delivered");
    const b = await orderLine("completed");
    for (const [line, rating] of [
      [a, 4],
      [b, 5],
    ] as const) {
      const saved = await saveReview(db, {
        orderId: line.orderId,
        orderItemId: line.itemId,
        userId: null,
        locale: "en",
        draft: { ...good, rating },
      });
      await moderateReview(db, {
        reviewId: saved.id,
        decision: "approved",
        reason: null,
        staffId,
      });
    }
    expect((await productRatings(db, [a.productId])).get(a.productId)).toEqual({
      average: 4.5,
      count: 2,
    });
  });
});

describe("bag reminders", () => {
  async function leftBag(input: {
    email: string | null;
    hoursAgo: number;
    reminder?: boolean;
  }) {
    const variant = await piece();
    const bagId = await bag.createBag(
      db,
      { userId: null, tokenHash: `t-${Math.random()}` },
      "ar",
      "ILS",
    );
    await bag.addToBag(db, bagId, variant.id, 1);
    if (input.email)
      await saveDraft(db, bagId, {
        email: input.email,
        reminder: input.reminder ?? true,
      });
    await db
      .update(s.carts)
      .set({ updatedAt: new Date(Date.now() - input.hoursAgo * 3_600_000) })
      .where(eq(s.carts.id, bagId));
    return bagId;
  }

  async function reminders(bagId: string) {
    return db
      .select()
      .from(s.notifications)
      .where(
        and(
          eq(s.notifications.template, "cartReminder"),
          sql`${s.notifications.payload}->'refs'->>'cartId' = ${bagId}`,
        ),
      );
  }

  it("reminds once, only those who asked, after the wait and before it is stale", async () => {
    const asked = await leftBag({ email: "noa@example.com", hoursAgo: 4 });
    const tooSoon = await leftBag({ email: "maya@example.com", hoursAgo: 1 });
    const notAsked = await leftBag({
      email: "rona@example.com",
      hoursAgo: 4,
      reminder: false,
    });
    const stale = await leftBag({ email: "old@example.com", hoursAgo: 24 * 8 });

    expect(await queueBagReminders(db)).toBe(1);
    const [sent] = await reminders(asked);
    expect(sent?.recipient).toBe("noa@example.com");
    expect(sent?.locale).toBe("ar");
    expect(sent?.purpose).toBe("marketing");
    for (const id of [tooSoon, notAsked, stale])
      expect(await reminders(id)).toHaveLength(0);

    // Once per bag, even if the box is ticked again.
    await saveDraft(db, asked, { email: "noa@example.com", reminder: false });
    await saveDraft(db, asked, { email: "noa@example.com", reminder: true });
    await db
      .update(s.carts)
      .set({ updatedAt: new Date(Date.now() - 5 * 3_600_000) })
      .where(eq(s.carts.id, asked));
    expect(await queueBagReminders(db)).toBe(0);

    const list = await listUnfinishedBags(db, {});
    const row = list.rows.find((r) => r.id === asked);
    expect(row?.pieces).toBe(1);
    expect(row?.valueMinor).toBeGreaterThan(0);
    expect(list.reminded).toBeGreaterThanOrEqual(1);
  });

  it("is checked again at sending, and its stop link stops only that bag", async () => {
    const bagId = await leftBag({ email: "lea@example.com", hoursAgo: 4 });
    expect(await queueBagReminders(db)).toBe(1);
    expect(await bagReminderAllowed(db, bagId, "LEA@example.com")).toBe(true);
    expect(await bagReminderAllowed(db, bagId, "someone@example.com")).toBe(
      false,
    );

    const who = `c:${bagId}`;
    expect(unsubscribeTargetValid(who, signValue("unsubscribe", who))).toBe(
      true,
    );
    expect(unsubscribeTargetValid(who, "forged")).toBe(false);
    expect(await unsubscribe(db, who)).toBe(true);
    expect(await bagReminderAllowed(db, bagId, "lea@example.com")).toBe(false);
    const [cancelled] = await reminders(bagId);
    expect(cancelled?.status).toBe("cancelled");

    // A bag that became an order is not reminded either.
    const ordered = await leftBag({ email: "tal@example.com", hoursAgo: 4 });
    await db
      .update(s.carts)
      .set({ status: "converted" })
      .where(eq(s.carts.id, ordered));
    expect(await bagReminderAllowed(db, ordered, "tal@example.com")).toBe(
      false,
    );
  });

  it("moves a reminded bag to the browser that opens its link", async () => {
    const reminded = await leftBag({ email: "gal@example.com", hoursAgo: 4 });
    const other = await piece("LX-RG-001-SILVER-52");
    const browserBag = await bag.createBag(
      db,
      { userId: null, tokenHash: "other-browser" },
      "en",
      "ILS",
    );
    await bag.addToBag(db, browserBag, other.id, 2);
    await bag.takeOverGuestBag(db, reminded, browserBag, "new-browser-token");

    expect(
      await bag.findBag(db, { userId: null, tokenHash: "new-browser-token" }),
    ).toBe(reminded);
    expect(
      await bag.findBag(db, { userId: null, tokenHash: "other-browser" }),
    ).toBeNull();
    const lines = await db
      .select()
      .from(s.cartItems)
      .where(eq(s.cartItems.cartId, reminded));
    expect(lines.map((line) => line.quantity).sort()).toEqual([1, 2]);
  });

  it("stays quiet when switched off", async () => {
    await writeSetting(
      db,
      BAG_REMINDER_KEY,
      { enabled: false, delayHours: 3 },
      staffId,
    );
    await leftBag({ email: "off@example.com", hoursAgo: 4 });
    expect(await queueBagReminders(db)).toBe(0);
    await writeSetting(
      db,
      BAG_REMINDER_KEY,
      { enabled: true, delayHours: 3 },
      staffId,
    );
  });
});
