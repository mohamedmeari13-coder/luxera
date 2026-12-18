import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectPglite, type Connection } from "@/db/connect";
import * as s from "@/db/schema";
import { seedDemoCatalog } from "@/db/seed/demo";
import { seedReferenceData } from "@/db/seed/reference";

/*
 * The storefront's queries against a fresh in-memory database holding the demo catalogue.
 * The app's database holder is pointed at it before the catalog modules load.
 */
let connection: Connection;
type Catalog = {
  listing: typeof import("@/lib/catalog/listing");
  product: typeof import("@/lib/catalog/product");
  categories: typeof import("@/lib/catalog/categories");
  collections: typeof import("@/lib/catalog/collections");
};
let catalog: Catalog;

beforeAll(async () => {
  connection = connectPglite();
  await connection.migrate();
  await seedReferenceData(connection.db);
  await seedDemoCatalog(connection.db);
  (globalThis as { __luxeraDb?: unknown }).__luxeraDb = {
    connection,
    ready: Promise.resolve(),
  };
  catalog = {
    listing: await import("@/lib/catalog/listing"),
    product: await import("@/lib/catalog/product"),
    categories: await import("@/lib/catalog/categories"),
    collections: await import("@/lib/catalog/collections"),
  };
});

afterAll(async () => {
  await connection.close();
});

describe("listing", () => {
  it("lists every demo product, featured first", async () => {
    const result = await catalog.listing.listProducts({
      locale: "en",
      currency: "ILS",
      scope: {},
    });
    expect(result.total).toBe(16);
    expect(
      result.items
        .slice(0, 6)
        .every((item) =>
          [
            "Pearl drop earrings",
            "Pearl gift set",
            "Mini top-handle bag",
            "Petite round watch",
            "Octagon pendant necklace",
            "Solitaire ring",
          ].includes(item.title),
        ),
    ).toBe(true);
  });

  it("shows a category with everything under it", async () => {
    const list = await catalog.categories.getCategories("en");
    const jewelry = list.find((c) => c.code === "jewelry")!;
    const result = await catalog.listing.listProducts({
      locale: "en",
      currency: "ILS",
      scope: {
        categoryIds: catalog.categories.descendantIds(list, jewelry.id),
      },
    });
    expect(result.total).toBe(9);
    expect(jewelry.productCount).toBe(9);
  });

  it("sorts by the price paid today, sales included", async () => {
    const result = await catalog.listing.listProducts({
      locale: "en",
      currency: "ILS",
      scope: {},
      sort: "price-asc",
    });
    const paid = result.items.map(
      (item) => item.price!.saleMinor ?? item.price!.amountMinor,
    );
    expect(paid).toEqual([...paid].sort((a, b) => a - b));
    expect(paid[0]).toBe(19000);
  });

  it("filters by metal and by stock", async () => {
    const silver = await catalog.listing.listProducts({
      locale: "en",
      currency: "ILS",
      scope: {},
      filters: { values: { metal: ["silver_925"] } },
    });
    expect(silver.items.map((i) => i.slug).sort()).toEqual([
      "oval-bangle",
      "sculpted-hoops",
      "solitaire-ring",
    ]);
    const inStock = await catalog.listing.listProducts({
      locale: "en",
      currency: "ILS",
      scope: {},
      filters: { inStock: true },
    });
    expect(
      inStock.items.find((i) => i.slug === "fine-link-bracelet"),
    ).toBeUndefined();
    expect(inStock.total).toBe(15);
  });

  it("leads each filtered card with the matching variant: its picture, stamp and link", async () => {
    const silver = await catalog.listing.listProducts({
      locale: "en",
      currency: "ILS",
      scope: {},
      filters: { values: { metal: ["silver_925"] } },
    });
    const ring = silver.items.find((i) => i.slug === "solitaire-ring");
    expect(ring?.image?.src).toBe("/demo/ring-solitaire-silver.svg");
    expect(ring?.hallmark?.mark).toBe("925");
    expect(ring?.href).toBe(
      "/en/product/solitaire-ring?variant=LX-RG-001-SILVER-50",
    );
    const plain = await catalog.listing.listProducts({
      locale: "en",
      currency: "ILS",
      scope: { search: "solitaire" },
    });
    expect(plain.items[0]?.image?.src).toBe("/demo/ring-solitaire-gold.svg");
    expect(plain.items[0]?.href).toBe("/en/product/solitaire-ring");
  });

  it("ignores filter values it does not know", async () => {
    const result = await catalog.listing.listProducts({
      locale: "en",
      currency: "ILS",
      scope: {},
      filters: { values: { metal: ["unobtainium"] } },
    });
    expect(result.total).toBe(16);
  });

  it("pages through results", async () => {
    const page2 = await catalog.listing.listProducts({
      locale: "en",
      currency: "ILS",
      scope: {},
      pageSize: 6,
      page: 2,
    });
    expect(page2).toMatchObject({ page: 2, pageCount: 3, total: 16 });
    expect(page2.items).toHaveLength(6);
    const beyond = await catalog.listing.listProducts({
      locale: "en",
      currency: "ILS",
      scope: {},
      pageSize: 6,
      page: 99,
    });
    expect(beyond.page).toBe(3);
  });

  it("searches names in the page language and product codes, treating % and _ as text", async () => {
    const arabic = await catalog.listing.listProducts({
      locale: "ar",
      currency: "ILS",
      scope: { search: "لؤلؤ" },
    });
    expect(arabic.items.map((i) => i.slug)).toContain("pearl-drop-earrings");
    const code = await catalog.listing.listProducts({
      locale: "en",
      currency: "ILS",
      scope: { search: "lx-wt-001" },
    });
    expect(code.items.map((i) => i.slug)).toEqual(["petite-round-watch"]);
    const wildcard = await catalog.listing.listProducts({
      locale: "en",
      currency: "ILS",
      scope: { search: "%" },
    });
    expect(wildcard.total).toBe(0);
  });

  it("describes each card: price from, sale, stock and hallmark", async () => {
    const result = await catalog.listing.listProducts({
      locale: "he",
      currency: "EUR",
      scope: {},
    });
    const bySlug = (slug: string) => result.items.find((i) => i.slug === slug)!;
    expect(bySlug("solitaire-ring")).toMatchObject({
      priceFrom: true,
      price: { currency: "EUR", amountMinor: 10800 },
      hallmark: { mark: "925" },
    });
    expect(bySlug("octagon-pendant-necklace").price).toMatchObject({
      amountMinor: 17500,
      saleMinor: 14000,
    });
    expect(bySlug("fine-link-bracelet")).toMatchObject({
      soldOut: true,
      lowStock: null,
    });
    expect(bySlug("pave-band")).toMatchObject({ lowStock: 3, isNew: true });
    expect(bySlug("pearl-drop-earrings").title).toBe("עגילי פנינה נופלים");
  });

  it("offers filters for what is in scope only", async () => {
    const list = await catalog.categories.getCategories("en");
    const bags = list.find((c) => c.code === "bags")!;
    const facets = await catalog.listing.getFacets("en", {
      categoryIds: [bags.id],
    });
    expect(facets.map((f) => f.code)).toEqual(["colour"]);
    expect(facets[0]!.values.map((v) => v.code).sort()).toEqual([
      "black",
      "champagne",
      "ivory",
    ]);
  });

  it("leaves out drafts and products with no base price", async () => {
    await connection.db
      .update(s.products)
      .set({ status: "draft" })
      .where(eq(s.products.sku, "LX-HR-001"));
    const result = await catalog.listing.listProducts({
      locale: "en",
      currency: "ILS",
      scope: {},
    });
    expect(
      result.items.find((i) => i.slug === "pearl-barrette"),
    ).toBeUndefined();
    await connection.db
      .update(s.products)
      .set({ status: "active" })
      .where(eq(s.products.sku, "LX-HR-001"));
  });
});

describe("product page", () => {
  it("finds a product with its options, facts and pictures per metal", async () => {
    const found = await catalog.product.getProductPage(
      "en",
      "solitaire-ring",
      "ILS",
    );
    expect(found.kind).toBe("found");
    if (found.kind !== "found") return;
    const product = found.product;
    expect(product.options.map((o) => o.code)).toEqual(["metal", "ring_size"]);
    expect(product.facts.map((f) => `${f.code}:${f.value}`)).toContain(
      "stone:Cubic zirconia",
    );
    expect(product.variants).toHaveLength(8);
    const silver = product.variants.find(
      (v) => v.values.metal === "silver_925",
    )!;
    const pictures = silver.imageIds.map(
      (id) => product.images.find((i) => i.id === id)!.src,
    );
    expect(pictures).toEqual([
      "/demo/ring-solitaire-silver.svg",
      "/demo/ring-solitaire-silver-detail.svg",
    ]);
    expect(silver.price).toMatchObject({ currency: "ILS", amountMinor: 42000 });
  });

  it("treats a value shared by every variant as a fact, not a choice", async () => {
    const found = await catalog.product.getProductPage(
      "en",
      "twin-band-ring",
      "ILS",
    );
    if (found.kind !== "found") throw new Error("missing");
    expect(found.product.options.map((o) => o.code)).toEqual([
      "colour",
      "ring_size",
    ]);
    expect(found.product.facts).toContainEqual({
      code: "metal",
      name: "Metal",
      value: "Stainless steel",
      hallmark: "316L",
    });
  });

  it("chooses the variant from the address", async () => {
    const found = await catalog.product.getProductPage(
      "en",
      "solitaire-ring",
      "ILS",
    );
    if (found.kind !== "found") throw new Error("missing");
    const product = found.product;
    const target = product.variants.find(
      (v) => v.values.metal === "silver_925" && v.values.ring_size === "eu_54",
    )!;
    expect(
      catalog.product.chooseVariant(product, { variant: target.sku }).id,
    ).toBe(target.id);
    expect(
      catalog.product.chooseVariant(product, {
        metal: "silver_925",
        ring_size: "eu_54",
      }).id,
    ).toBe(target.id);
    expect(catalog.product.chooseVariant(product, { variant: "NOPE" }).id).toBe(
      product.defaultVariantId,
    );
    expect(target.available).toBe(0);
  });

  it("says when a slug belongs to another language and when nothing matches", async () => {
    const t = s.productTranslations;
    const hebrew = and(eq(t.locale, "he"), eq(t.slug, "pearl-drop-earrings"));
    await connection.db
      .update(t)
      .set({ slug: "pearl-drop-earrings-he" })
      .where(hebrew);
    try {
      expect(
        await catalog.product.getProductPage(
          "he",
          "pearl-drop-earrings",
          "ILS",
        ),
      ).toEqual({ kind: "moved", slug: "pearl-drop-earrings-he" });
      expect(
        (
          await catalog.product.getProductPage(
            "he",
            "pearl-drop-earrings-he",
            "ILS",
          )
        ).kind,
      ).toBe("found");
      expect(
        await catalog.product.getProductPage(
          "en",
          "pearl-drop-earrings-he",
          "ILS",
        ),
      ).toEqual({ kind: "moved", slug: "pearl-drop-earrings" });
    } finally {
      await connection.db
        .update(t)
        .set({ slug: "pearl-drop-earrings" })
        .where(and(eq(t.locale, "he"), eq(t.slug, "pearl-drop-earrings-he")));
    }
    expect(
      await catalog.product.getProductPage("he", "nothing-here", "ILS"),
    ).toEqual({ kind: "missing" });
  });

  it("finds collections in their order", async () => {
    const list = await catalog.collections.getCollections("ar");
    expect(list.map((c) => c.code)).toEqual(["pearl_edit", "everyday_gold"]);
    const pearl = list[0]!;
    const result = await catalog.listing.listProducts({
      locale: "ar",
      currency: "ILS",
      scope: { collectionId: pearl.id },
    });
    expect(result.items.map((i) => i.slug)).toEqual([
      "pearl-drop-earrings",
      "pearl-strand-necklace",
      "pearl-gift-set",
      "pearl-barrette",
    ]);
  });
});
