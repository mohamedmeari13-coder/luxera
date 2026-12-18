import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectPglite, type Connection } from "@/db/connect";
import * as s from "@/db/schema";
import { seedDemoCatalog } from "@/db/seed/demo";
import { seedDemoShipping } from "@/db/seed/demo-shipping";
import { seedReferenceData } from "@/db/seed/reference";
import {
  exportCatalog,
  exportColumns,
  importCatalog,
} from "@/lib/admin/catalog-csv";
import {
  deleteCategory,
  listCategories,
  saveCategory,
} from "@/lib/admin/categories";
import { parseCsv, toCsv } from "@/lib/admin/csv";
import { listCustomers, setCustomerStatus } from "@/lib/admin/customers";
import { adjustStock, stockHistory, stockList } from "@/lib/admin/inventory";
import {
  cancelOrder,
  listOrders,
  loadAdminOrder,
  orderCounts,
  setOrderStatus,
} from "@/lib/admin/orders";
import { overview } from "@/lib/admin/overview";
import {
  activityLog,
  browserSummary,
  securityAlerts,
} from "@/lib/admin/security";
import { saveMethod, saveProvider } from "@/lib/admin/settings";
import { permissionList, systemRoles } from "@/lib/auth/permissions";
import * as bag from "@/lib/bag/core";
import { deliveryOptions } from "@/lib/checkout/core";
import { placeOrder } from "@/lib/orders/core";
import { beginPayment, settle, type Resolver } from "@/lib/payments/core";
import type { PaymentAdapter } from "@/lib/payments/types";
import { markShipment, recordShipment } from "@/lib/shipping/core";
import { inviteStaff, permissionsOf } from "@/lib/staff/core";
import { noTax } from "./support/tax";

/*
 * The admin panel's rules on a real (in-memory) database. Payments come from a stand-in provider
 * that only these tests use; the panel itself never marks anything paid.
 */

let connection: Connection;
let db: Connection["db"];
let owner: string;

beforeAll(async () => {
  connection = connectPglite();
  await connection.migrate();
  await seedReferenceData(connection.db);
  await seedDemoCatalog(connection.db);
  await seedDemoShipping(connection.db);
  db = connection.db;
  owner = (
    await inviteStaff(db, {
      email: "owner@luxera.test",
      displayName: "Owner",
      roleIds: [await roleId("owner")],
      actorUserId: null,
    })
  ).userId;
});

afterAll(async () => {
  await connection.close();
});

async function roleId(code: string) {
  const [row] = await db
    .select({ id: s.roles.id })
    .from(s.roles)
    .where(eq(s.roles.code, code));
  return row!.id;
}

async function variantId(sku: string) {
  const [row] = await db
    .select({ id: s.productVariants.id })
    .from(s.productVariants)
    .where(eq(s.productVariants.sku, sku));
  if (!row) throw new Error(`no variant ${sku}`);
  return row.id;
}

async function stockOf(variant: string) {
  const [row] = await db
    .select()
    .from(s.inventory)
    .where(
      and(
        eq(s.inventory.variantId, variant),
        eq(s.inventory.locationCode, "main"),
      ),
    );
  return row!;
}

const orderRow = async (id: string) =>
  (await db.select().from(s.orders).where(eq(s.orders.id, id)))[0]!;

function standInProvider(): Resolver {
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

const telAviv = {
  fullName: "Dana Levi",
  line1: "Rothschild 1",
  city: "Tel Aviv",
  countryCode: "IL",
  phone: "+972501234567",
};

/** An order in Israel at the store's standard rate; paid through the payment engine unless `unpaid`. */
async function order(
  sku: string,
  options: { unpaid?: boolean; userId?: string | null; quantity?: number } = {},
) {
  const piece = await variantId(sku);
  await db
    .update(s.inventory)
    .set({ onHand: 20, reserved: 0 })
    .where(eq(s.inventory.variantId, piece));
  const bagId = await bag.createBag(
    db,
    { userId: null, tokenHash: `t-${Math.random()}` },
    "en",
    "ILS",
  );
  await bag.addToBag(db, bagId, piece, options.quantity ?? 1);
  const view = await bag.viewBag(db, bagId, "en", "ILS");
  const { options: methods } = await deliveryOptions(db, telAviv, view, "en");
  const placed = await placeOrder(db, {
    cartId: bagId,
    view,
    email: "customer@example.com",
    address: telAviv,
    method: methods[0]!,
    userId: options.userId ?? null,
    locale: "en",
    tax: noTax(view),
    incoterm: null,
  });
  const resolve = standInProvider();
  if (!options.unpaid) {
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
        deliveryLabel: methods[0]!.name,
      },
      resolve,
    );
    await settle(
      db,
      started.paymentId,
      { status: "captured", amountMinor: placed.totalMinor, currency: "ILS" },
      "webhook",
    );
  }
  return { ...placed, piece, resolve };
}

// ---------------------------------------------------------------- admin permissions (spec test 18)

function filesUnder(dir: string, name: RegExp): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    return statSync(full).isDirectory()
      ? filesUnder(full, name)
      : name.test(entry)
        ? [full]
        : [];
  });
}

describe("admin permissions", () => {
  it("gives the built-in roles only what their names say", async () => {
    const holder = async (role: string) => {
      const { userId } = await inviteStaff(db, {
        email: `${role}@luxera.test`,
        displayName: role,
        roleIds: [await roleId(role)],
        actorUserId: owner,
      });
      return permissionsOf(db, userId);
    };
    const support = await holder("support");
    expect(support.has("orders.view")).toBe(true);
    expect(support.has("orders.refund")).toBe(false);
    expect(support.has("customers.view")).toBe(true);
    expect(support.has("customers.edit")).toBe(false);
    const fulfilment = await holder("fulfilment");
    expect(fulfilment.has("shipping.manage")).toBe(true);
    expect(fulfilment.has("orders.refund")).toBe(false);
    expect(fulfilment.has("settings.payments")).toBe(false);
    const catalog = await holder("catalog");
    expect(catalog.has("inventory.adjust")).toBe(true);
    expect(catalog.has("products.costs")).toBe(false);
    expect(catalog.has("orders.view")).toBe(false);
    const manager = await holder("manager");
    expect(manager.has("staff.manage")).toBe(false);
    expect(manager.has("settings.payments")).toBe(false);
    expect(manager.has("orders.refund")).toBe(true);
    expect((await permissionsOf(db, owner)).size).toBe(permissionList.length);
    expect(
      systemRoles.find((role) => role.code === "owner")!.permissions,
    ).toHaveLength(permissionList.length);
  });

  it("checks a permission on the server in every admin action", () => {
    const dir = path.join(process.cwd(), "src/app/admin/actions");
    for (const file of readdirSync(dir)) {
      if (file === "auth.ts") continue; // signing in comes before any permission
      const text = readFileSync(path.join(dir, file), "utf8");
      const actions = text.split(/^export async function /m).slice(1);
      expect(actions.length, file).toBeGreaterThan(0);
      for (const body of actions) {
        const name = body.slice(0, body.indexOf("("));
        expect(
          /(guarded|staffWith)\(\s*("[a-z]+\.[a-z]+"|[^,]*\? "[a-z]+\.[a-z]+" : "[a-z]+\.[a-z]+")/.test(
            body,
          ),
          `${file}: ${name}`,
        ).toBe(true);
      }
    }
  });

  it("checks the signed-in staff member on every admin page and download", () => {
    const admin = path.join(process.cwd(), "src/app/admin");
    const pages = [
      ...filesUnder(path.join(admin, "(panel)"), /^page\.tsx$/),
      ...filesUnder(path.join(admin, "(print)"), /^page\.tsx$/),
    ];
    expect(pages.length).toBeGreaterThan(20);
    for (const page of pages) {
      const text = readFileSync(page, "utf8");
      expect(text.includes("requireStaff()"), page).toBe(true);
      // Only the overview and the person's own account need nothing beyond being staff.
      if (!/\(panel\)[\\/](page|account[\\/]page)\.tsx$/.test(page))
        expect(/can\(member, "[a-z]+\.[a-z]+"\)/.test(text), page).toBe(true);
    }
    const routes = [
      path.join(admin, "labels/[id]/route.ts"),
      path.join(admin, "products-export/route.ts"),
      path.join(admin, "tax-report/route.ts"),
      path.join(process.cwd(), "src/app/api/admin/media/route.ts"),
    ];
    for (const route of routes)
      expect(
        /can\(session\.member, "[a-z]+\.[a-z]+"\)/.test(
          readFileSync(route, "utf8"),
        ),
        route,
      ).toBe(true);
  });
});

// ---------------------------------------------------------------- inventory updates (spec test 19)

describe("inventory updates", () => {
  it("adds, takes away and sets stock, recording each change", async () => {
    const piece = await variantId("LX-RG-001-SILVER-54");
    await db
      .update(s.inventory)
      .set({ onHand: 4, reserved: 0 })
      .where(eq(s.inventory.variantId, piece));
    expect(
      await adjustStock(
        db,
        {
          variantId: piece,
          mode: "add",
          quantity: 6,
          reason: "receive",
          note: "",
        },
        owner,
      ),
    ).toBe(10);
    expect(
      await adjustStock(
        db,
        {
          variantId: piece,
          mode: "remove",
          quantity: 1,
          reason: "damage",
          note: "Scratched",
        },
        owner,
      ),
    ).toBe(9);
    expect(
      await adjustStock(
        db,
        {
          variantId: piece,
          mode: "set",
          quantity: 7,
          reason: "adjustment",
          note: "Counted the shelf",
        },
        owner,
      ),
    ).toBe(7);
    expect((await stockOf(piece)).onHand).toBe(7);
    const history = await stockHistory(db, piece);
    expect(
      history.slice(0, 3).map((row) => [row.reason, row.onHandDelta]),
    ).toEqual([
      ["adjustment", -2],
      ["damage", -1],
      ["receive", 6],
    ]);
    const [audit] = await db
      .select()
      .from(s.auditLogs)
      .where(
        and(
          eq(s.auditLogs.action, "inventory.adjusted"),
          eq(s.auditLogs.entityId, piece),
        ),
      )
      .orderBy(sql`${s.auditLogs.createdAt} DESC`)
      .limit(1);
    expect(audit?.actorUserId).toBe(owner);
  });

  it("refuses to go below zero, below the pieces held for orders, or to correct without a reason", async () => {
    const piece = await variantId("LX-RG-001-SILVER-54");
    await db
      .update(s.inventory)
      .set({ onHand: 3, reserved: 2 })
      .where(eq(s.inventory.variantId, piece));
    await expect(
      adjustStock(
        db,
        {
          variantId: piece,
          mode: "remove",
          quantity: 4,
          reason: "damage",
          note: "",
        },
        owner,
      ),
    ).rejects.toThrow("Only 3 pieces are on hand.");
    await expect(
      adjustStock(
        db,
        {
          variantId: piece,
          mode: "set",
          quantity: 1,
          reason: "adjustment",
          note: "Recount",
        },
        owner,
      ),
    ).rejects.toThrow("2 pieces are held for unpaid orders");
    await expect(
      adjustStock(
        db,
        {
          variantId: piece,
          mode: "set",
          quantity: 5,
          reason: "adjustment",
          note: " ",
        },
        owner,
      ),
    ).rejects.toThrow("Say briefly why");
    await expect(
      adjustStock(
        db,
        {
          variantId: piece,
          mode: "add",
          quantity: 1.5,
          reason: "receive",
          note: "",
        },
        owner,
      ),
    ).rejects.toThrow("whole number");
    const row = await stockOf(piece);
    expect([row.onHand, row.reserved]).toEqual([3, 2]);
    await db
      .update(s.inventory)
      .set({ reserved: 0 })
      .where(eq(s.inventory.variantId, piece));
  });

  it("lists what runs low and what is out", async () => {
    const piece = await variantId("LX-RG-002-STAINL-GOLD-52");
    await db
      .update(s.inventory)
      .set({ onHand: 0, reserved: 0 })
      .where(eq(s.inventory.variantId, piece));
    const out = await stockList(db, { view: "out" });
    expect(out.rows.some((row) => row.variantId === piece)).toBe(true);
    expect(out.rows.every((row) => row.onHand - row.reserved <= 0)).toBe(true);
    const low = await stockList(db, { view: "low" });
    expect(
      low.rows.every((row) => row.onHand - row.reserved <= row.threshold),
    ).toBe(true);
    const found = await stockList(db, { q: "STAINL-GOLD-52" });
    expect(found.rows.map((row) => row.sku)).toContain(
      "LX-RG-002-STAINL-GOLD-52",
    );
  });
});

// ---------------------------------------------------------------- spreadsheets

describe("CSV files", () => {
  it("round-trip quotes, commas, line breaks, Arabic and Hebrew", () => {
    const rows = [
      ["sku", "title", "note"],
      ["A-1", 'Ring "Luna", gold', "two\r\nlines"],
      ["A-2", "خاتم القمر", "טבעת ירח"],
    ];
    const text = toCsv(rows);
    expect(text.startsWith("﻿")).toBe(true);
    expect(parseCsv(text)).toEqual(rows);
  });

  it("keeps formulas from running in a spreadsheet, and gives the text back on import", () => {
    const text = toCsv([['=HYPERLINK("x")', "+1", "-5", "@cmd"]]);
    expect(text).toContain("'+1");
    expect(text).toContain(",-5,"); // a plain negative number stays a number
    expect(parseCsv(text)).toEqual([['=HYPERLINK("x")', "+1", "-5", "@cmd"]]);
  });

  it("refuses an unfinished quote", () => {
    expect(() => parseCsv('a,"b\nc')).toThrow();
  });
});

describe("catalogue import and export", () => {
  it("exports every variant, and a re-import of the same file changes nothing", async () => {
    const file = await exportCatalog(db, false);
    const [header, ...rows] = parseCsv(file);
    expect(header).toEqual(exportColumns(false));
    const variants = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(s.productVariants);
    expect(rows).toHaveLength(variants[0]!.n);
    const summary = await importCatalog(db, file, {
      dryRun: true,
      mayCost: false,
      mayStock: true,
      actorUserId: owner,
    });
    expect(summary.errors).toEqual([]);
    expect([
      summary.newProducts,
      summary.newVariants,
      summary.updatedVariants,
      summary.stockChanges,
    ]).toEqual([0, 0, 0, 0]);
  });

  const header = "product_sku,variant_sku,title_en,price_ILS,stock";

  it("checks without saving, then saves new pieces as drafts", async () => {
    const file = `${header}\r\nLX-TEST-9,LX-TEST-9-A,Test pendant,450,3\r\n`;
    const check = await importCatalog(db, file, {
      dryRun: true,
      mayCost: false,
      mayStock: true,
      actorUserId: owner,
    });
    expect(check.errors).toEqual([]);
    expect(check.newProducts).toBe(1);
    expect(
      await db.select().from(s.products).where(eq(s.products.sku, "LX-TEST-9")),
    ).toHaveLength(0);

    const saved = await importCatalog(db, file, {
      dryRun: false,
      mayCost: false,
      mayStock: true,
      actorUserId: owner,
    });
    expect(saved.errors).toEqual([]);
    const [product] = await db
      .select()
      .from(s.products)
      .where(eq(s.products.sku, "LX-TEST-9"));
    expect(product?.status).toBe("draft");
    expect((await stockOf(await variantId("LX-TEST-9-A"))).onHand).toBe(3);
  });

  it("saves nothing when any row has a problem", async () => {
    const piece = await variantId("LX-TEST-9-A");
    const file = `${header}\r\nLX-TEST-9,LX-TEST-9-A,Test pendant,500,9\r\nLX-TEST-10,LX-TEST-10-A,,300,1\r\n`;
    const result = await importCatalog(db, file, {
      dryRun: false,
      mayCost: false,
      mayStock: true,
      actorUserId: owner,
    });
    expect(result.errors).toEqual([
      "Row 3: LX-TEST-10 is new: give its English name (title_en).",
    ]);
    expect((await stockOf(piece)).onHand).toBe(3);
    expect(
      await db
        .select()
        .from(s.products)
        .where(eq(s.products.sku, "LX-TEST-10")),
    ).toHaveLength(0);
  });

  it("counts a changed price as one update", async () => {
    const file = `${header}\r\nLX-TEST-9,LX-TEST-9-A,Test pendant,520,3\r\n`;
    const result = await importCatalog(db, file, {
      dryRun: false,
      mayCost: false,
      mayStock: true,
      actorUserId: owner,
    });
    expect([
      result.errors,
      result.updatedVariants,
      result.stockChanges,
    ]).toEqual([[], 1, 0]);
    const [price] = await db
      .select()
      .from(s.variantPrices)
      .where(
        and(
          eq(s.variantPrices.variantId, await variantId("LX-TEST-9-A")),
          eq(s.variantPrices.currencyCode, "ILS"),
        ),
      );
    expect(price?.priceMinor).toBe(52000);
  });

  it("leaves stock alone for a role that may not change it, and refuses unknown columns", async () => {
    const piece = await variantId("LX-TEST-9-A");
    const file = `${header}\r\nLX-TEST-9,LX-TEST-9-A,Test pendant,450,50\r\n`;
    const result = await importCatalog(db, file, {
      dryRun: false,
      mayCost: false,
      mayStock: false,
      actorUserId: owner,
    });
    expect(result.notes.join(" ")).toContain("stock column was left out");
    expect((await stockOf(piece)).onHand).toBe(3);
    const bad = await importCatalog(
      db,
      "product_sku,variant_sku,price_ILS,secret\r\nA,B,1,x\r\n",
      {
        dryRun: true,
        mayCost: false,
        mayStock: false,
        actorUserId: owner,
      },
    );
    expect(bad.errors[0]).toContain('Unknown column "secret"');
  });
});

// ---------------------------------------------------------------- categories

describe("categories", () => {
  it("creates a category and refuses to delete one that holds pieces", async () => {
    const id = await saveCategory(
      db,
      null,
      {
        code: "anklets",
        parentId: null,
        sort: 9,
        isActive: true,
        texts: {
          en: {
            name: "Anklets",
            slug: "",
            description: "",
            seoTitle: "",
            seoDescription: "",
          },
        },
      },
      owner,
    );
    const listed = (await listCategories(db)).find((row) => row.id === id);
    expect(listed?.code).toBe("anklets");
    await deleteCategory(db, id, owner);
    expect((await listCategories(db)).some((row) => row.id === id)).toBe(false);
    const used = (await listCategories(db)).find((row) => row.products > 0)!;
    await expect(deleteCategory(db, used.id, owner)).rejects.toThrow();
  });
});

// ---------------------------------------------------------------- orders

describe("orders", () => {
  it("moves a paid order through the working steps, never past them", async () => {
    const placed = await order("LX-RG-003-GOLD14-52");
    expect((await orderRow(placed.orderId)).status).toBe("paid");
    const toShip = await listOrders(db, { view: "to_ship" });
    expect(toShip.rows.map((row) => row.id)).toContain(placed.orderId);
    await expect(
      setOrderStatus(db, placed.orderId, "completed", owner),
    ).rejects.toThrow("cannot be marked");
    await setOrderStatus(db, placed.orderId, "processing", owner);
    await setOrderStatus(db, placed.orderId, "ready_to_ship", owner);
    expect((await orderRow(placed.orderId)).status).toBe("ready_to_ship");
    // The panel cannot mark an order paid: only a captured payment does.
    await expect(
      setOrderStatus(db, placed.orderId, "paid", owner),
    ).rejects.toThrow();
  });

  it("finds orders by number, email and name", async () => {
    const placed = await order("LX-RG-003-GOLD14-52");
    for (const q of [placed.number, "customer@example", "dana lev"])
      expect((await listOrders(db, { q })).rows.map((row) => row.id)).toContain(
        placed.orderId,
      );
    expect((await listOrders(db, { q: "nobody-here" })).total).toBe(0);
  });

  it("cancels an unpaid order and lets go of its held pieces", async () => {
    const placed = await order("LX-RG-001-SILVER-54", {
      unpaid: true,
      quantity: 2,
    });
    expect((await stockOf(placed.piece)).reserved).toBe(2);
    await expect(
      cancelOrder(db, placed.orderId, " ", owner, placed.resolve),
    ).rejects.toThrow("Say why");
    const { wasPaid } = await cancelOrder(
      db,
      placed.orderId,
      "Customer asked",
      owner,
      placed.resolve,
    );
    expect(wasPaid).toBe(false);
    const row = await orderRow(placed.orderId);
    expect([row.status, row.cancelReason]).toEqual([
      "cancelled",
      "Customer asked",
    ]);
    expect((await stockOf(placed.piece)).reserved).toBe(0);
  });

  it("cancels a paid order before it leaves: pieces go back and the money shows as owed", async () => {
    const placed = await order("LX-RG-001-SILVER-54");
    const before = (await stockOf(placed.piece)).onHand;
    const owedBefore = (await orderCounts(db)).refunds;
    await cancelOrder(
      db,
      placed.orderId,
      "Out of the right size",
      owner,
      placed.resolve,
    );
    expect((await stockOf(placed.piece)).onHand).toBe(before + 1);
    expect((await orderCounts(db)).refunds).toBe(owedBefore + 1);
    expect(
      (await listOrders(db, { view: "refunds" })).rows.map((row) => row.id),
    ).toContain(placed.orderId);
    await expect(
      cancelOrder(db, placed.orderId, "again", owner, placed.resolve),
    ).rejects.toThrow("cannot be cancelled");
  });

  it("refuses to cancel a sent order, and marks a hand-booked parcel forward only", async () => {
    const placed = await order("LX-RG-002-STAINL-GOLD-52");
    const { shipmentId } = await recordShipment(db, {
      orderId: placed.orderId,
      carrierCode: "israel_post",
      trackingNumber: "RR123456785IL",
      mode: "test",
      actor: { label: "Owner" },
    });
    expect((await orderRow(placed.orderId)).status).toBe("shipped");
    await expect(
      cancelOrder(db, placed.orderId, "Changed mind", owner, placed.resolve),
    ).rejects.toThrow("cannot be cancelled");
    await markShipment(db, shipmentId, "in_transit", { label: "Owner" });
    await expect(
      markShipment(db, shipmentId, "in_transit", { label: "Owner" }),
    ).rejects.toThrow("cannot be marked");
    await markShipment(db, shipmentId, "delivered", { label: "Owner" });
    const loaded = await loadAdminOrder(db, placed.number);
    expect(loaded?.order.status).toBe("delivered");
    expect(loaded?.parcels[0]?.status).toBe("delivered");
    await setOrderStatus(db, placed.orderId, "completed", owner);
    expect((await orderRow(placed.orderId)).status).toBe("completed");
  });

  it("counts paid orders in the overview, by currency and country", async () => {
    const figures = await overview(db, "30d");
    expect(figures.orders).toBeGreaterThanOrEqual(4);
    expect(
      figures.byCurrency.find((row) => row.currency === "ILS")?.orders,
    ).toBe(figures.orders);
    expect(figures.byCountry.find((row) => row.country === "IL")?.orders).toBe(
      figures.orders,
    );
    expect(figures.grossBaseMinor).toBeGreaterThan(0);
    expect(figures.bestSellers.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------- customers

describe("customers", () => {
  it("suspends an account with a reason, signs it out, and opens it again", async () => {
    const [customer] = await db
      .insert(s.users)
      .values({ email: "maya@example.com", name: "Maya Cohen" })
      .returning({ id: s.users.id });
    await db.insert(s.userSessions).values({
      userId: customer!.id,
      token: "session-token-for-test",
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    await expect(
      setCustomerStatus(db, customer!.id, "suspended", "", owner),
    ).rejects.toThrow("Say why");
    await setCustomerStatus(
      db,
      customer!.id,
      "suspended",
      "Repeated chargebacks",
      owner,
    );
    const sessions = await db
      .select()
      .from(s.userSessions)
      .where(eq(s.userSessions.userId, customer!.id));
    expect(sessions).toHaveLength(0);
    expect(
      (await listCustomers(db, { segment: "suspended" })).rows.map(
        (row) => row.id,
      ),
    ).toContain(customer!.id);
    await setCustomerStatus(db, customer!.id, "active", "", owner);
    expect(
      (await listCustomers(db, { segment: "suspended" })).rows.map(
        (row) => row.id,
      ),
    ).not.toContain(customer!.id);
  });

  it("never lists staff as customers or lets the customer screens touch them", async () => {
    const everyone = await listCustomers(db, { q: "luxera.test" });
    expect(everyone.total).toBe(0);
    await expect(
      setCustomerStatus(db, owner, "suspended", "test", owner),
    ).rejects.toThrow("no such customer");
  });

  it("counts only paid orders as spending", async () => {
    const [customer] = await db
      .insert(s.users)
      .values({ email: "noa@example.com", name: "Noa Bar" })
      .returning({ id: s.users.id });
    await order("LX-RG-003-GOLD14-52", { userId: customer!.id, unpaid: true });
    expect(
      (await listCustomers(db, { segment: "never" })).rows.map((row) => row.id),
    ).toContain(customer!.id);
    const paid = await order("LX-RG-003-GOLD14-52", { userId: customer!.id });
    const [row] = (await listCustomers(db, { q: "noa@example.com" })).rows;
    expect(row?.orders).toBe(1);
    expect(row?.spentMinor).toBe((await orderRow(paid.orderId)).baseTotalMinor);
    // The order page shows the same count beside the customer.
    const page = await loadAdminOrder(
      db,
      (await orderRow(paid.orderId)).number,
    );
    expect(page?.customer?.orders).toBe(1);
    expect(
      (await listCustomers(db, { segment: "once" })).rows.map((r) => r.id),
    ).toContain(customer!.id);
  });
});

// ---------------------------------------------------------------- settings and security

describe("settings", () => {
  it("refuses to offer a payment provider whose keys are not on the server", async () => {
    for (const name of Object.keys(process.env))
      if (name.startsWith("PAYPLUS_TEST_")) delete process.env[name];
    await expect(
      saveProvider(
        db,
        "payplus",
        "test",
        {
          enabled: true,
          currencies: ["ILS"],
          methods: ["card"],
          maxInstallments: 1,
        },
        owner,
      ),
    ).rejects.toThrow("keys are not on this server yet");
    await saveProvider(
      db,
      "payplus",
      "test",
      {
        enabled: false,
        currencies: ["ILS", "USD"],
        methods: ["card"],
        maxInstallments: 3,
      },
      owner,
    );
    const [row] = await db
      .select()
      .from(s.paymentProviders)
      .where(
        and(
          eq(s.paymentProviders.code, "payplus"),
          eq(s.paymentProviders.environment, "test"),
        ),
      );
    expect(row?.isEnabled).toBe(false);
  });

  it("changes a store rate's price, but never a carrier's", async () => {
    const methods = await db.select().from(s.shippingMethods);
    const store = methods.find((m) => m.rateSource === "manual")!;
    await saveMethod(
      db,
      store.id,
      {
        isActive: true,
        priceMinor: 3500,
        freeOverMinor: null,
        minDays: 2,
        maxDays: 5,
      },
      owner,
    );
    const [saved] = await db
      .select()
      .from(s.shippingMethods)
      .where(eq(s.shippingMethods.id, store.id));
    expect([
      saved?.priceMinor,
      saved?.freeOverMinor,
      saved?.maxDeliveryDays,
    ]).toEqual([3500, null, 5]);
    const carrier = methods.find((m) => m.rateSource === "carrier")!;
    await saveMethod(
      db,
      carrier.id,
      {
        isActive: false,
        priceMinor: 1,
        freeOverMinor: null,
        minDays: 1,
        maxDays: 1,
      },
      owner,
    );
    const [after] = await db
      .select()
      .from(s.shippingMethods)
      .where(eq(s.shippingMethods.id, carrier.id));
    expect(after?.isActive).toBe(false);
    expect(after?.priceMinor).toBe(carrier.priceMinor);
  });
});

describe("security page", () => {
  it("warns when only one person can manage staff, and logs what staff did", async () => {
    const alerts = await securityAlerts(db);
    expect(
      alerts.some((alert) =>
        alert.text.startsWith("Only one person can manage staff"),
      ),
    ).toBe(true);
    const log = await activityLog(db, { who: "admin", q: "inventory" });
    expect(log.total).toBeGreaterThan(0);
    expect(
      log.rows.every(
        (row) => row.action.includes("inventory") || row.actor === "Owner",
      ),
    ).toBe(true);
  });

  it("names browsers in plain words", () => {
    expect(
      browserSummary(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36",
      ),
    ).toBe("Chrome on Windows");
    expect(
      browserSummary(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
      ),
    ).toBe("Safari on iPhone or iPad");
    expect(browserSummary(null)).toBe("—");
  });
});
