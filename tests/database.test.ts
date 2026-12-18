import { count, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectPglite, type Connection } from "@/db/connect";
import * as s from "@/db/schema";
import { seedReferenceData } from "@/db/seed/reference";
import { permissionList } from "@/lib/auth/permissions";

/*
 * The schema and its rules, on a fresh in-memory Postgres (PGlite) with every migration applied.
 * Each "rejects" test proves the database itself refuses bad data, whatever the app code does.
 */
let connection: Connection;

beforeAll(async () => {
  connection = connectPglite();
  await connection.migrate();
  await seedReferenceData(connection.db);
  await seedReferenceData(connection.db); // a second run must change nothing
});

afterAll(async () => {
  await connection.close();
});

const db = () => connection.db;

async function rejects(promise: Promise<unknown>, pattern: RegExp) {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught, "the database accepted it").toBeDefined();
  const text = [caught, (caught as { cause?: unknown }).cause]
    .map((e) => String((e as Error)?.message ?? e))
    .join(" ");
  expect(text).toMatch(pattern);
}

async function makeVariant(sku: string) {
  const [product] = await db()
    .insert(s.products)
    .values({ sku: `STYLE-${sku}` })
    .returning();
  const [variant] = await db()
    .insert(s.productVariants)
    .values({ productId: product!.id, sku, isDefault: true })
    .returning();
  return { product: product!, variant: variant! };
}

async function makeOrder(number: string) {
  const [order] = await db()
    .insert(s.orders)
    .values({
      number,
      email: "buyer@example.com",
      locale: "en",
      marketCode: "IL",
      currencyCode: "ILS",
      subtotalMinor: 10000,
      totalMinor: 10000,
      pricesIncludeTax: true,
      baseCurrencyCode: "ILS",
      baseTotalMinor: 10000,
    })
    .returning();
  return order!;
}

describe("reference data", () => {
  it("has four currencies with ILS as the only base", async () => {
    const rows = await db().select().from(s.currencies);
    expect(rows.map((r) => r.code).sort()).toEqual([
      "EUR",
      "GBP",
      "ILS",
      "USD",
    ]);
    expect(rows.filter((r) => r.isBase).map((r) => r.code)).toEqual(["ILS"]);
  });

  it("has the four markets and every country, none open for shipping yet", async () => {
    expect(
      (await db().select().from(s.markets)).map((m) => m.code).sort(),
    ).toEqual(["EU", "IL", "INTL", "UK"]);
    const [all] = await db().select({ total: count() }).from(s.countries);
    expect(all?.total).toBe(250);
    const [open] = await db()
      .select({ total: count() })
      .from(s.countries)
      .where(eq(s.countries.isShippingEnabled, true));
    expect(open?.total).toBe(0);
    const [germany] = await db()
      .select()
      .from(s.countries)
      .where(eq(s.countries.code, "DE"));
    expect(germany).toMatchObject({ marketCode: "EU", isEuMember: true });
  });

  it("has the ten categories, each named in three languages", async () => {
    const [categories] = await db()
      .select({ total: count() })
      .from(s.categories);
    expect(categories?.total).toBe(10);
    const [names] = await db()
      .select({ total: count() })
      .from(s.categoryTranslations);
    expect(names?.total).toBe(30);
    const rings = await db()
      .select({
        name: s.categoryTranslations.name,
        locale: s.categoryTranslations.locale,
      })
      .from(s.categoryTranslations)
      .innerJoin(
        s.categories,
        eq(s.categories.id, s.categoryTranslations.categoryId),
      )
      .where(eq(s.categories.code, "rings"));
    expect(Object.fromEntries(rings.map((r) => [r.locale, r.name]))).toEqual({
      en: "Rings",
      ar: "خواتم",
      he: "טבעות",
    });
  });

  it("gives the owner every permission and support no refunds", async () => {
    const granted = async (role: string) =>
      (
        await db()
          .select({ code: s.rolePermissions.permissionCode })
          .from(s.rolePermissions)
          .innerJoin(s.roles, eq(s.roles.id, s.rolePermissions.roleId))
          .where(eq(s.roles.code, role))
      ).map((r) => r.code);
    expect((await granted("owner")).sort()).toEqual(
      permissionList.map((p) => p.code).sort(),
    );
    expect(await granted("support")).not.toContain("orders.refund");
    expect(await granted("manager")).not.toContain("staff.manage");
  });

  it("lists every payment provider and carrier switched off, in test and live", async () => {
    const providers = await db().select().from(s.paymentProviders);
    expect(providers).toHaveLength(12);
    expect(providers.every((p) => !p.isEnabled)).toBe(true);
    const carriers = await db().select().from(s.shippingCarriers);
    expect(carriers).toHaveLength(10);
    expect(carriers.every((c) => !c.isEnabled)).toBe(true);
  });

  it("adds no tax rates or shipping prices on its own", async () => {
    expect(await db().select().from(s.taxRules)).toHaveLength(0);
    expect(await db().select().from(s.shippingMethods)).toHaveLength(0);
  });
});

describe("database rules", () => {
  it("rejects negative stock and reservations beyond stock", async () => {
    const { variant } = await makeVariant("RULE-STOCK");
    await rejects(
      db().insert(s.inventory).values({ variantId: variant.id, onHand: -1 }),
      /inventory_on_hand_nonnegative/,
    );
    await rejects(
      db()
        .insert(s.inventory)
        .values({ variantId: variant.id, onHand: 2, reserved: 3 }),
      /inventory_reserved_within_stock/,
    );
  });

  it("rejects a sale price that is not below the price", async () => {
    const { variant } = await makeVariant("RULE-SALE");
    await rejects(
      db().insert(s.variantPrices).values({
        variantId: variant.id,
        currencyCode: "ILS",
        priceMinor: 10000,
        salePriceMinor: 10000,
      }),
      /variant_prices_sale_below_price/,
    );
  });

  it("rejects a price in a currency the store does not have", async () => {
    const { variant } = await makeVariant("RULE-CURRENCY");
    await rejects(
      db().insert(s.variantPrices).values({
        variantId: variant.id,
        currencyCode: "JPY",
        priceMinor: 100,
      }),
      /foreign key/i,
    );
  });

  it("rejects the same provider event twice (webhook replay)", async () => {
    const event = {
      provider: "payplus",
      environment: "test" as const,
      eventId: "evt-1",
      eventType: "payment.succeeded",
      signatureValid: true,
      payload: {},
      payloadSha256: "x",
    };
    await db().insert(s.webhookEvents).values(event);
    await rejects(
      db().insert(s.webhookEvents).values(event),
      /webhook_events_provider_event_key/,
    );
  });

  it("rejects a second payment with the same idempotency key, and refunds above the captured amount", async () => {
    const order = await makeOrder("LX-TEST01");
    const payment = {
      orderId: order.id,
      provider: "payplus",
      environment: "test" as const,
      amountMinor: 10000,
      currencyCode: "ILS",
      idempotencyKey: "pay-1",
    };
    await db().insert(s.payments).values(payment);
    await rejects(
      db().insert(s.payments).values(payment),
      /payments_idempotency_key/,
    );
    await rejects(
      db()
        .insert(s.payments)
        .values({
          ...payment,
          idempotencyKey: "pay-2",
          capturedMinor: 5000,
          refundedMinor: 6000,
        }),
      /payments_refunded_range/,
    );
  });

  it("keeps the payment trail and audit log append-only", async () => {
    const order = await makeOrder("LX-TEST02");
    const [payment] = await db()
      .insert(s.payments)
      .values({
        orderId: order.id,
        provider: "payplus",
        environment: "test",
        amountMinor: 10000,
        currencyCode: "ILS",
        idempotencyKey: "pay-3",
      })
      .returning();
    const [event] = await db()
      .insert(s.paymentEvents)
      .values({ paymentId: payment!.id, type: "created", source: "system" })
      .returning();
    await rejects(
      db()
        .update(s.paymentEvents)
        .set({ type: "edited" })
        .where(eq(s.paymentEvents.id, event!.id)),
      /cannot be changed/,
    );
    await rejects(
      db().delete(s.paymentEvents).where(eq(s.paymentEvents.id, event!.id)),
      /cannot be changed or deleted/,
    );

    const [log] = await db()
      .insert(s.auditLogs)
      .values({ actorType: "system", action: "test" })
      .returning();
    await rejects(
      db()
        .update(s.auditLogs)
        .set({ action: "edited" })
        .where(eq(s.auditLogs.id, log!.id)),
      /cannot be changed/,
    );
  });

  it("rejects malformed coupons", async () => {
    await rejects(
      db()
        .insert(s.coupons)
        .values({ code: "WELCOME10", kind: "percent", percentBps: 10001 }),
      /coupons_kind_values/,
    );
    await rejects(
      db()
        .insert(s.coupons)
        .values({ code: "welcome", kind: "percent", percentBps: 1000 }),
      /coupons_code_format/,
    );
    await rejects(
      db()
        .insert(s.coupons)
        .values({ code: "FIXED50", kind: "fixed", amountMinor: 5000 }),
      /coupons_kind_values/,
    );
  });

  it("rejects a store-priced shipping method without a price", async () => {
    const [zone] = await db()
      .insert(s.shippingZones)
      .values({ code: "test-zone", name: { en: "Test" } })
      .returning();
    await rejects(
      db()
        .insert(s.shippingMethods)
        .values({
          zoneId: zone!.id,
          code: "std",
          name: { en: "Standard" },
          kind: "standard",
          rateSource: "manual",
        }),
      /shipping_methods_source_fields/,
    );
  });

  it("rejects mixed-case emails, bad phone numbers and unknown languages", async () => {
    await rejects(
      db().insert(s.users).values({ email: "Someone@Example.com" }),
      /users_email_lowercase/,
    );
    await rejects(
      db()
        .insert(s.users)
        .values({ email: "a@example.com", preferredLocale: "fr" }),
      /users_locale_check/,
    );
    const [user] = await db()
      .insert(s.users)
      .values({ email: "b@example.com" })
      .returning();
    await rejects(
      db()
        .insert(s.customerProfiles)
        .values({ userId: user!.id, phone: "0501234567" }),
      /customer_profiles_phone_e164/,
    );
    await db()
      .insert(s.customerProfiles)
      .values({ userId: user!.id, phone: "+972501234567" });
  });

  it("allows one default shipping address per customer", async () => {
    const [user] = await db()
      .insert(s.users)
      .values({ email: "c@example.com" })
      .returning();
    const address = {
      userId: user!.id,
      fullName: "Test",
      line1: "1 Street",
      city: "Haifa",
      countryCode: "IL",
      isDefaultShipping: true,
    };
    await db().insert(s.addresses).values(address);
    await rejects(
      db().insert(s.addresses).values(address),
      /addresses_one_default_shipping/,
    );
  });

  it("indexes the columns the shop filters on", async () => {
    const result = await connection.db.execute(
      sql`SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`,
    );
    const names = (
      result as unknown as { rows: Array<{ indexname: string }> }
    ).rows.map((r) => r.indexname);
    for (const name of [
      "orders_user_idx",
      "product_categories_category_idx",
      "notifications_queue_idx",
      "jobs_ready_idx",
      "webhook_events_status_idx",
    ]) {
      expect(names).toContain(name);
    }
  });
});
