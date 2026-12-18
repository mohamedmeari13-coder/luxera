import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectPglite, type Connection } from "@/db/connect";
import * as s from "@/db/schema";
import { seedDemoShipping } from "@/db/seed/demo-shipping";
import { seedReferenceData } from "@/db/seed/reference";
import { createBag } from "@/lib/bag/core";
import * as checkout from "@/lib/checkout/core";

let connection: Connection;
let db: Connection["db"];

beforeAll(async () => {
  connection = connectPglite();
  await connection.migrate();
  await seedReferenceData(connection.db);
  db = connection.db;
});

afterAll(async () => {
  await connection.close();
});

describe("delivery", () => {
  it("is open nowhere until the owner sets it up", async () => {
    expect(await checkout.deliveryCountries(db)).toEqual([]);
    expect(
      await checkout.deliveryOptions(
        db,
        { countryCode: "IL" },
        { currency: "ILS", subtotalMinor: 10000 },
        "en",
      ),
    ).toEqual({ options: [], pricedIn: null });
  });

  it("opens the demo countries once, and only once", async () => {
    expect(await seedDemoShipping(db)).toBe(3);
    expect(await seedDemoShipping(db)).toBe(0);
    const open = await checkout.deliveryCountries(db);
    expect(open).toEqual(expect.arrayContaining(["IL", "DE", "FR", "GB"]));
    expect(open).not.toContain("US");
  });

  it("prices the store's rates, free above the threshold", async () => {
    const below = await checkout.deliveryOptions(
      db,
      { countryCode: "IL" },
      { currency: "ILS", subtotalMinor: 30000 },
      "he",
    );
    expect(below.options.map((o) => [o.name, o.priceMinor, o.source])).toEqual([
      ["משלוח רגיל", 2990, "store"],
      ["משלוח מהיר", 4900, "store"],
    ]);
    const above = await checkout.deliveryOptions(
      db,
      { countryCode: "IL" },
      { currency: "ILS", subtotalMinor: 40000 },
      "en",
    );
    expect(above.options.map((o) => o.priceMinor)).toEqual([0, 4900]);
    expect(above.options[0]?.regularMinor).toBe(2990);
  });

  it("asks for the rate's currency instead of converting a delivery price", async () => {
    expect(
      await checkout.deliveryOptions(
        db,
        { countryCode: "DE" },
        { currency: "ILS", subtotalMinor: 50000 },
        "en",
      ),
    ).toEqual({ options: [], pricedIn: "EUR" });
    const inEuro = await checkout.deliveryOptions(
      db,
      { countryCode: "DE" },
      { currency: "EUR", subtotalMinor: 12000 },
      "en",
    );
    expect(inEuro.options).toHaveLength(1);
    expect(inEuro.options[0]).toMatchObject({
      currency: "EUR",
      priceMinor: 1500,
      minDays: 5,
      maxDays: 9,
    });
    expect(
      await checkout.deliveryOptions(
        db,
        { countryCode: "US" },
        { currency: "USD", subtotalMinor: 12000 },
        "en",
      ),
    ).toEqual({ options: [], pricedIn: null });
  });

  it("hides switched-off methods and closed countries", async () => {
    const [express] = await db
      .select({ id: s.shippingMethods.id })
      .from(s.shippingMethods)
      .where(eq(s.shippingMethods.code, "demo_express"));
    await db
      .update(s.shippingMethods)
      .set({ isActive: false })
      .where(eq(s.shippingMethods.id, express!.id));
    expect(
      (
        await checkout.deliveryOptions(
          db,
          { countryCode: "IL" },
          { currency: "ILS", subtotalMinor: 100 },
          "en",
        )
      ).options,
    ).toHaveLength(1);
    await db
      .update(s.shippingMethods)
      .set({ isActive: true })
      .where(eq(s.shippingMethods.id, express!.id));

    await db
      .update(s.countries)
      .set({ isShippingEnabled: false })
      .where(eq(s.countries.code, "GB"));
    expect(await checkout.deliveryCountries(db)).not.toContain("GB");
    expect(
      (
        await checkout.deliveryOptions(
          db,
          { countryCode: "GB" },
          { currency: "GBP", subtotalMinor: 100 },
          "en",
        )
      ).options,
    ).toEqual([]);
    await db
      .update(s.countries)
      .set({ isShippingEnabled: true })
      .where(eq(s.countries.code, "GB"));
  });
});

describe("the checkout draft", () => {
  it("keeps the email, address and method on the bag", async () => {
    const bagId = await createBag(
      db,
      { userId: null, tokenHash: "draft-test" },
      "en",
      "ILS",
    );
    expect(await checkout.readDraft(db, bagId)).toEqual({
      email: null,
      address: null,
      methodId: null,
      updates: null,
      reminder: false,
      couponCode: null,
      pointsToUse: 0,
      marketCode: "IL",
    });
    const address = {
      fullName: "Dana Levi",
      line1: "Herzl 1",
      city: "Tel Aviv",
      postalCode: "6100000",
      countryCode: "IL",
    };
    await checkout.saveDraft(db, bagId, {
      email: "dana@example.com",
      address,
      currency: "ILS",
    });
    const [method] = await db
      .select({ id: s.shippingMethods.id })
      .from(s.shippingMethods)
      .where(
        and(
          eq(s.shippingMethods.code, "demo_standard"),
          eq(s.shippingMethods.currencyCode, "ILS"),
        ),
      );
    await checkout.saveDraft(db, bagId, { methodId: method!.id });
    expect(await checkout.readDraft(db, bagId)).toEqual({
      email: "dana@example.com",
      address,
      methodId: method!.id,
      updates: null,
      reminder: false,
      couponCode: null,
      pointsToUse: 0,
      marketCode: "IL",
    });
  });

  it("keeps the order-updates choice and the bag reminder only when asked", async () => {
    const bagId = await createBag(
      db,
      { userId: null, tokenHash: "draft-choices" },
      "en",
      "ILS",
    );
    await checkout.saveDraft(db, bagId, {
      email: "dana@example.com",
      reminder: true,
    });
    await checkout.saveDraft(db, bagId, { updates: "whatsapp" });
    expect(await checkout.readDraft(db, bagId)).toMatchObject({
      updates: "whatsapp",
      reminder: true,
    });
    // A new address in the email step without the box ticked ends the reminder.
    await checkout.saveDraft(db, bagId, {
      email: "other@example.com",
      reminder: false,
    });
    const [row] = await db
      .select({ recovery: s.carts.recoveryEmail })
      .from(s.carts)
      .where(eq(s.carts.id, bagId));
    expect(row?.recovery).toBeNull();
    expect((await checkout.readDraft(db, bagId)).reminder).toBe(false);
  });

  it("adds delivery to the total only once it is chosen", () => {
    const bag = { currency: "ILS" as const, subtotalMinor: 42000 };
    expect(checkout.quote(bag, null)).toEqual({
      currency: "ILS",
      subtotalMinor: 42000,
      discountMinor: 0,
      deliveryMinor: null,
      deliveryDiscountMinor: 0,
      addedTaxMinor: 0,
      totalMinor: 42000,
      tax: null,
    });
    const option = { priceMinor: 4900 } as checkout.DeliveryOption;
    expect(checkout.quote(bag, option).totalMinor).toBe(46900);
    // A discount comes off the pieces; free delivery shows what it saved.
    expect(
      checkout.quote(bag, option, null, {
        discountMinor: 4200,
        freeShipping: true,
      }),
    ).toMatchObject({
      discountMinor: 4200,
      deliveryMinor: 0,
      deliveryDiscountMinor: 4900,
      totalMinor: 37800,
    });
  });

  it("adds tax only where prices exclude it", () => {
    const bag = { currency: "ILS" as const, subtotalMinor: 42000 };
    const option = { priceMinor: 4900 } as checkout.DeliveryOption;
    const tax = {
      pricesIncludeTax: false,
      lines: [],
      shipping: { rateBps: 0, taxMinor: 0, ruleId: null },
      taxMinor: 7560,
      addedMinor: 7560,
      breakdown: [],
      overLimit: null,
    };
    expect(checkout.quote(bag, option, tax)).toMatchObject({
      addedTaxMinor: 7560,
      totalMinor: 42000 + 4900 + 7560,
    });
    expect(
      checkout.quote(bag, option, {
        ...tax,
        pricesIncludeTax: true,
        addedMinor: 0,
      }).totalMinor,
    ).toBe(46900);
  });
});
