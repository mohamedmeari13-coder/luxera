import { eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JsonLd } from "@/components/seo/JsonLd";
import { connectPglite, type Connection } from "@/db/connect";
import * as s from "@/db/schema";
import { seedDemoCatalog } from "@/db/seed/demo";
import { seedReferenceData } from "@/db/seed/reference";
import { verificationCode } from "@/lib/search/settings";
import { privatePaths, sitemapEntries } from "@/lib/search/sitemap";
import { breadcrumbLd, productLd } from "@/lib/search/structured";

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

const base = "https://shop.example";

describe("site map", () => {
  it("lists each public page in every language, with the others beside it", async () => {
    const entries = await sitemapEntries(db, base);
    const urls = entries.map((e) => e.url);
    expect(urls).toContain(`${base}/en`);
    expect(urls).toContain(`${base}/he/shop`);
    const ring = entries.find((e) => e.url.endsWith("/en/product/pave-band"));
    expect(ring).toBeDefined();
    expect(Object.keys(ring!.alternates.languages).sort()).toEqual(
      ["ar", "en", "he"].sort(),
    );
    // No private page, and no duplicates.
    expect(
      urls.some((u) => /\/(account|checkout|bag|order)(\/|$)/.test(u)),
    ).toBe(false);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("leaves out a piece that is not published", async () => {
    const [piece] = await db
      .select({ id: s.products.id })
      .from(s.products)
      .innerJoin(
        s.productTranslations,
        eq(s.productTranslations.productId, s.products.id),
      )
      .where(eq(s.productTranslations.slug, "pave-band"));
    await db
      .update(s.products)
      .set({ status: "draft" })
      .where(eq(s.products.id, piece!.id));
    const urls = (await sitemapEntries(db, base)).map((e) => e.url);
    expect(urls.some((u) => u.endsWith("/product/pave-band"))).toBe(false);
    await db
      .update(s.products)
      .set({ status: "active" })
      .where(eq(s.products.id, piece!.id));
  });

  it("asks engines to skip private pages in every language", () => {
    const paths = privatePaths();
    expect(paths).toContain("/admin");
    expect(paths).toContain("/he/checkout");
    expect(paths).toContain("/ar/account");
  });
});

describe("structured data", () => {
  const facts = {
    name: "Pavé band",
    description: "A band set with small stones.",
    url: `${base}/en/product/pave-band`,
    sku: "LX-RG-002",
    brand: "LUXÉRA",
    images: ["/media/ring.jpg", "/demo/sample.svg"],
    variants: [
      {
        sku: "A",
        available: 3,
        price: { amountMinor: 39000, saleMinor: 31200, currency: "ILS" },
      },
      {
        sku: "B",
        available: 0,
        price: { amountMinor: 39000, saleMinor: null, currency: "ILS" },
      },
      { sku: "C", available: 2, price: null },
    ],
    rating: null,
    reviews: [],
  };

  it("states the price and stock shown, and no rating without reviews", () => {
    const ld = productLd(base, facts);
    expect(ld.image).toEqual([`${base}/media/ring.jpg`]);
    expect(ld.offers).toHaveLength(2);
    expect(ld.offers![0]).toMatchObject({
      price: "312.00",
      priceCurrency: "ILS",
      availability: "https://schema.org/InStock",
    });
    expect(ld.offers![1]!.availability).toBe("https://schema.org/OutOfStock");
    expect("aggregateRating" in ld).toBe(false);
  });

  it("adds the rating from published reviews", () => {
    const ld = productLd(base, {
      ...facts,
      rating: { average: 4.5, count: 2 },
      reviews: [
        {
          rating: 5,
          title: null,
          body: "Lovely",
          authorName: "Dana L.",
          createdAt: new Date("2026-12-01T10:00:00Z"),
        },
      ],
    }) as Record<string, unknown>;
    expect(ld.aggregateRating).toMatchObject({
      ratingValue: 4.5,
      reviewCount: 2,
    });
    expect((ld.review as unknown[]).length).toBe(1);
  });

  it("can't be broken out of by text inside it", () => {
    const html = renderToStaticMarkup(
      JsonLd({
        data: breadcrumbLd([
          { name: "</script><script>alert(1)</script>", url: base },
        ]),
      }),
    );
    expect(html).not.toContain("</script><script>");
    expect(html).toContain("\\u003c/script>");
  });
});

describe("verification codes", () => {
  it("takes the code or the whole tag", () => {
    expect(verificationCode("")).toBeNull();
    expect(verificationCode("abcDEF123_-xyz")).toBe("abcDEF123_-xyz");
    expect(
      verificationCode(
        '<meta name="google-site-verification" content="Zx9_abcdefghijk" />',
      ),
    ).toBe("Zx9_abcdefghijk");
    expect(verificationCode("<script>bad</script>")).toBe("invalid");
  });
});
