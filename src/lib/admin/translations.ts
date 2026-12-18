import { asc } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { locales, type Locale } from "@/i18n/config";

/*
 * Translation coverage for the panel: which pieces, categories and collections still lack their
 * Arabic or Hebrew text. The shop shows English where a translation is missing, so a gap is never
 * a broken page, but it is a page in the wrong language.
 */

type Gap = { id: string; label: string; missing: Locale[]; fields: string[] };

const has = (value: string | null | undefined) => Boolean(value?.trim());

export async function translationGaps(db: Database) {
  const [
    products,
    productTexts,
    categories,
    categoryTexts,
    collections,
    collectionTexts,
  ] = await Promise.all([
    db
      .select({
        id: s.products.id,
        sku: s.products.sku,
        status: s.products.status,
      })
      .from(s.products)
      .orderBy(asc(s.products.sku)),
    db.select().from(s.productTranslations),
    db
      .select({ id: s.categories.id, isActive: s.categories.isActive })
      .from(s.categories),
    db.select().from(s.categoryTranslations),
    db
      .select({ id: s.collections.id, isActive: s.collections.isActive })
      .from(s.collections),
    db.select().from(s.collectionTranslations),
  ]);

  const productGaps: Gap[] = [];
  for (const product of products) {
    if (product.status === "archived") continue;
    const texts = productTexts.filter((row) => row.productId === product.id);
    const english = texts.find((row) => row.locale === "en");
    const missing: Locale[] = [];
    const fields = new Set<string>();
    for (const locale of locales) {
      const row = texts.find((text) => text.locale === locale);
      const gaps = [
        !has(row?.title) && "name",
        !has(row?.slug) && "address",
        has(english?.description) && !has(row?.description) && "description",
      ].filter(Boolean) as string[];
      if (gaps.length) {
        missing.push(locale);
        gaps.forEach((gap) => fields.add(gap));
      }
    }
    if (missing.length)
      productGaps.push({
        id: product.id,
        label: english?.title
          ? `${english.title} (${product.sku})`
          : product.sku,
        missing,
        fields: [...fields],
      });
  }

  type Named = { owner: string; locale: string; name: string; slug: string };
  const simple = (
    items: Array<{ id: string; isActive: boolean }>,
    texts: Named[],
  ): Gap[] =>
    items.flatMap((item) => {
      const own = texts.filter((row) => row.owner === item.id);
      const english = own.find((row) => row.locale === "en");
      const missing = locales.filter((locale) => {
        const row = own.find((text) => text.locale === locale);
        return !has(row?.name) || !has(row?.slug);
      });
      return missing.length
        ? [
            {
              id: item.id,
              label: english?.name ?? "(no English name)",
              missing,
              fields: ["name or address"],
            },
          ]
        : [];
    });

  const categoryGaps = simple(
    categories,
    categoryTexts.map((row) => ({ ...row, owner: row.categoryId })),
  );
  const collectionGaps = simple(
    collections,
    collectionTexts.map((row) => ({
      owner: row.collectionId,
      locale: row.locale,
      name: row.title,
      slug: row.slug,
    })),
  );

  const pages = await db.select().from(s.storePages);
  const pageGaps: Gap[] = s.storePageKinds.flatMap((kind) => {
    const own = pages.filter((row) => row.kind === kind);
    if (own.length === 0) return [];
    const missing = locales.filter(
      (locale) => !own.some((row) => row.locale === locale),
    );
    return missing.length
      ? [{ id: kind, label: kind, missing, fields: ["title and text"] }]
      : [];
  });

  const counts = {
    products: products.filter((p) => p.status !== "archived").length,
    categories: categories.length,
    collections: collections.length,
  };
  return { productGaps, categoryGaps, collectionGaps, pageGaps, counts };
}
