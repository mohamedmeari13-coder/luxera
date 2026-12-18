import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectPglite, type Connection } from "@/db/connect";
import * as s from "@/db/schema";
import { seedDemoCatalog } from "@/db/seed/demo";
import { seedReferenceData } from "@/db/seed/reference";
import * as bag from "@/lib/bag/core";

let connection: Connection;
let db: Connection["db"];

beforeAll(async () => {
  connection = connectPglite();
  await connection.migrate();
  await seedReferenceData(connection.db);
  await seedDemoCatalog(connection.db);
  db = connection.db;
});

afterAll(async () => {
  await connection.close();
});

async function variant(sku: string) {
  const [row] = await db
    .select({ id: s.productVariants.id })
    .from(s.productVariants)
    .where(eq(s.productVariants.sku, sku));
  if (!row) throw new Error(`no variant ${sku}`);
  return row.id;
}

async function setStock(variantId: string, onHand: number) {
  await db
    .update(s.inventory)
    .set({ onHand, reserved: 0 })
    .where(eq(s.inventory.variantId, variantId));
}

async function guestBag() {
  return bag.createBag(
    db,
    { userId: null, tokenHash: `guest-${Math.random()}` },
    "en",
    "ILS",
  );
}

describe("adding to the bag", () => {
  it("adds one at a time, up to the stock that exists", async () => {
    const ring = await variant("LX-RG-001-GOLDVE-52");
    await setStock(ring, 2);
    const id = await guestBag();
    expect(await bag.addToBag(db, id, ring, 1)).toEqual({
      kind: "added",
      quantity: 1,
      limited: false,
    });
    expect(await bag.addToBag(db, id, ring, 1)).toEqual({
      kind: "added",
      quantity: 2,
      limited: false,
    });
    expect(await bag.addToBag(db, id, ring, 1)).toEqual({ kind: "allInBag" });
  });

  it("never goes above 20 of a piece", async () => {
    const ring = await variant("LX-RG-001-GOLDVE-54");
    await setStock(ring, 50);
    const id = await guestBag();
    expect(await bag.addToBag(db, id, ring, 25)).toEqual({
      kind: "added",
      quantity: 20,
      limited: true,
    });
  });

  it("refuses sold-out, unpublished and unknown pieces", async () => {
    const id = await guestBag();
    const bracelet = await variant("LX-BR-002-GOLD14");
    expect((await bag.addToBag(db, id, bracelet, 1)).kind).toBe("soldOut");
    const [draft] = await db
      .select({ id: s.products.id })
      .from(s.products)
      .where(eq(s.products.sku, "LX-HR-001"));
    await db
      .update(s.products)
      .set({ status: "draft" })
      .where(eq(s.products.id, draft!.id));
    try {
      expect(
        (await bag.addToBag(db, id, await variant("LX-HR-001-GOLDPL"), 1)).kind,
      ).toBe("notSellable");
    } finally {
      await db
        .update(s.products)
        .set({ status: "active" })
        .where(eq(s.products.id, draft!.id));
    }
    expect(
      (await bag.addToBag(db, id, "00000000-0000-4000-8000-000000000000", 1))
        .kind,
    ).toBe("notSellable");
  });
});

describe("changing the bag", () => {
  it("keeps quantities within stock and removes a line at zero", async () => {
    const hoops = await variant("LX-ER-002-GOLDVE");
    await setStock(hoops, 3);
    const id = await guestBag();
    await bag.addToBag(db, id, hoops, 1);
    const [line] = await db
      .select({ id: s.cartItems.id })
      .from(s.cartItems)
      .where(eq(s.cartItems.cartId, id));
    await bag.setLineQuantity(db, id, line!.id, 9);
    expect((await bag.viewBag(db, id, "en", "ILS")).lines[0]?.quantity).toBe(3);
    await bag.setLineQuantity(db, id, line!.id, 0);
    expect((await bag.viewBag(db, id, "en", "ILS")).lines).toHaveLength(0);
  });

  it("cannot touch another bag's lines", async () => {
    const watch = await variant("LX-WT-001-STAINL-BLACK");
    await setStock(watch, 5);
    const mine = await guestBag();
    const theirs = await guestBag();
    await bag.addToBag(db, theirs, watch, 1);
    const [line] = await db
      .select({ id: s.cartItems.id })
      .from(s.cartItems)
      .where(eq(s.cartItems.cartId, theirs));
    await bag.removeLine(db, mine, line!.id);
    await bag.setLineQuantity(db, mine, line!.id, 4);
    const [still] = await db
      .select({ quantity: s.cartItems.quantity })
      .from(s.cartItems)
      .where(eq(s.cartItems.id, line!.id));
    expect(still?.quantity).toBe(1);
  });

  it("lowers a quantity when stock runs short and marks a piece that is gone", async () => {
    const bangle = await variant("LX-BR-001-GOLDVE");
    const pearls = await variant("LX-NK-002-GOLDVE-45");
    await setStock(bangle, 4);
    await setStock(pearls, 2);
    const id = await guestBag();
    for (let i = 0; i < 3; i++) await bag.addToBag(db, id, bangle, 1);
    await bag.addToBag(db, id, pearls, 1);
    await setStock(bangle, 1);
    await setStock(pearls, 0);
    const before = await bag.viewBag(db, id, "en", "ILS");
    expect(before.lines.find((l) => l.variantId === bangle)).toMatchObject({
      quantity: 1,
      lowered: true,
      maxQuantity: 1,
    });
    const lowered = await bag.reconcileBag(db, id);
    expect(lowered).toHaveLength(1);
    const view = await bag.viewBag(db, id, "en", "ILS");
    expect(view.lines.find((l) => l.variantId === bangle)?.quantity).toBe(1);
    expect(view.lines.find((l) => l.variantId === pearls)?.status).toBe(
      "unavailable",
    );
    expect(view.ready).toBe(false);
    expect(view.count).toBe(1);
  });
});

describe("pricing the bag", () => {
  it("prices every piece in the chosen currency when each has a price in it", async () => {
    const ring = await variant("LX-RG-001-SILVER-50");
    await setStock(ring, 5);
    const id = await guestBag();
    await bag.addToBag(db, id, ring, 1);
    await bag.addToBag(db, id, ring, 1);
    const ils = await bag.viewBag(db, id, "en", "ILS");
    expect(ils).toMatchObject({
      currency: "ILS",
      subtotalMinor: 2 * 42000,
      count: 2,
      shownInBase: false,
      ready: true,
    });
    const eur = await bag.viewBag(db, id, "he", "EUR");
    expect(eur.currency).toBe("EUR");
    expect(eur.lines[0]?.title).toBe("טבעת סוליטר");
    expect(eur.lines[0]?.options).toContain("כסף סטרלינג");
  });

  it("falls back to shekels for the whole bag when one piece has no price in the currency", async () => {
    const ring = await variant("LX-RG-001-SILVER-52");
    const clutch = await variant("LX-BG-002-BLACK");
    await setStock(ring, 5);
    await setStock(clutch, 5);
    const id = await guestBag();
    await bag.addToBag(db, id, ring, 1);
    await bag.addToBag(db, id, clutch, 1);
    await db
      .delete(s.variantPrices)
      .where(
        and(
          eq(s.variantPrices.variantId, clutch),
          eq(s.variantPrices.currencyCode, "GBP"),
        ),
      );
    const view = await bag.viewBag(db, id, "en", "GBP");
    expect(view.currency).toBe("ILS");
    expect(view.shownInBase).toBe(true);
    expect(view.lines.every((l) => l.price?.currency === "ILS")).toBe(true);
  });
});

describe("signing in with a guest bag", () => {
  it("hands the guest bag to a customer who has none", async () => {
    const [user] = await db
      .insert(s.users)
      .values({ email: "bag-one@example.com" })
      .returning({ id: s.users.id });
    const id = await guestBag();
    expect(await bag.adoptBag(db, id, user!.id)).toBe(id);
    expect(await bag.findBag(db, { userId: user!.id, tokenHash: null })).toBe(
      id,
    );
  });

  it("adds the guest's pieces to the customer's existing bag", async () => {
    const [user] = await db
      .insert(s.users)
      .values({ email: "bag-two@example.com" })
      .returning({ id: s.users.id });
    const clip = await variant("LX-HR-001-GOLDPL");
    const glasses = await variant("LX-AC-001-BLACK");
    await setStock(clip, 3);
    await setStock(glasses, 3);
    const own = await bag.createBag(
      db,
      { userId: user!.id, tokenHash: null },
      "en",
      "ILS",
    );
    await bag.addToBag(db, own, clip, 1);
    const guest = await guestBag();
    await bag.addToBag(db, guest, clip, 1);
    await bag.addToBag(db, guest, glasses, 1);
    expect(await bag.adoptBag(db, guest, user!.id)).toBe(own);
    const view = await bag.viewBag(db, own, "en", "ILS");
    expect(view.lines.map((l) => [l.variantId, l.quantity])).toEqual(
      expect.arrayContaining([
        [clip, 2],
        [glasses, 1],
      ]),
    );
    const [closed] = await db
      .select({ status: s.carts.status })
      .from(s.carts)
      .where(eq(s.carts.id, guest));
    expect(closed?.status).toBe("merged");
  });
});
