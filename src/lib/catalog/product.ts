import "server-only";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/db";
import * as s from "@/db/schema";
import { defaultLocale, locales, type Locale } from "@/i18n/config";
import { baseCurrency, type CurrencyCode } from "@/lib/money/currencies";
import { resolveShelfPrice, type ShelfPrice } from "@/lib/money/pricing";
import { getExchangeRate } from "./rates";
import {
  imageSrc,
  isNew,
  isPublished,
  pick,
  type CatalogImage,
} from "./shared";

/** Attributes that change how a piece looks; a picture tied to a variant applies to all variants sharing these. */
const VISUAL_ATTRIBUTES = ["metal", "colour"];

export type OptionValue = {
  code: string;
  name: string;
  swatchHex: string | null;
};
export type ProductOption = {
  code: string;
  kind: string;
  name: string;
  values: OptionValue[];
};
export type ProductFact = {
  code: string;
  name: string;
  value: string;
  hallmark: string | null;
};

export type ProductVariantView = {
  id: string;
  sku: string;
  /** Attribute code → value code, for the options that vary. */
  values: Record<string, string>;
  price: ShelfPrice | null;
  available: number;
  hallmark: { mark: string; meaning: string } | null;
  imageIds: string[];
};

export type ProductPage = {
  id: string;
  sku: string;
  slug: string;
  slugs: Record<Locale, string>;
  title: string;
  subtitle: string | null;
  description: string;
  materials: string | null;
  care: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  isNew: boolean;
  lowStockThreshold: number;
  options: ProductOption[];
  facts: ProductFact[];
  variants: ProductVariantView[];
  defaultVariantId: string;
  images: CatalogImage[];
  primaryCategoryId: string | null;
  relatedIds: string[];
};

export type ProductLookup =
  | { kind: "found"; product: ProductPage }
  | { kind: "moved"; slug: string }
  | { kind: "missing" };

export async function getProductPage(
  locale: Locale,
  slug: string,
  currency: CurrencyCode,
): Promise<ProductLookup> {
  const db = await getDb();
  const t = s.productTranslations;
  const matches = await db
    .select({ productId: t.productId, locale: t.locale })
    .from(t)
    .innerJoin(s.products, eq(s.products.id, t.productId))
    .where(and(eq(t.slug, slug), isPublished()));
  const match = matches.find((m) => m.locale === locale) ?? matches[0];
  if (!match) return { kind: "missing" };

  const [product] = await db
    .select()
    .from(s.products)
    .where(eq(s.products.id, match.productId));
  if (!product) return { kind: "missing" };
  const translations = await db
    .select()
    .from(t)
    .where(eq(t.productId, product.id));
  const text =
    translations.find((row) => row.locale === locale) ??
    translations.find((row) => row.locale === defaultLocale) ??
    translations[0];
  if (!text) return { kind: "missing" };
  if (text.slug !== slug) return { kind: "moved", slug: text.slug };

  const variants = await db
    .select()
    .from(s.productVariants)
    .where(
      and(
        eq(s.productVariants.productId, product.id),
        eq(s.productVariants.isActive, true),
      ),
    )
    .orderBy(asc(s.productVariants.sort));
  if (variants.length === 0) return { kind: "missing" };
  const variantIds = variants.map((v) => v.id);

  const valueColumns = {
    attribute: s.attributes.code,
    attributeKind: s.attributes.kind,
    attributeName: s.attributes.name,
    attributeSort: s.attributes.sort,
    isOption: s.attributes.isVariantOption,
    code: s.attributeValues.code,
    name: s.attributeValues.name,
    swatchHex: s.attributeValues.swatchHex,
    hallmark: s.attributeValues.hallmark,
    valueSort: s.attributeValues.sort,
  };
  const [
    variantValues,
    productValues,
    prices,
    stock,
    images,
    categories,
    relations,
    rate,
  ] = await Promise.all([
    db
      .select({
        variantId: s.variantAttributeValues.variantId,
        ...valueColumns,
      })
      .from(s.variantAttributeValues)
      .innerJoin(
        s.attributeValues,
        eq(s.attributeValues.id, s.variantAttributeValues.attributeValueId),
      )
      .innerJoin(
        s.attributes,
        eq(s.attributes.id, s.attributeValues.attributeId),
      )
      .where(inArray(s.variantAttributeValues.variantId, variantIds)),
    db
      .select(valueColumns)
      .from(s.productAttributeValues)
      .innerJoin(
        s.attributeValues,
        eq(s.attributeValues.id, s.productAttributeValues.attributeValueId),
      )
      .innerJoin(
        s.attributes,
        eq(s.attributes.id, s.attributeValues.attributeId),
      )
      .where(eq(s.productAttributeValues.productId, product.id)),
    db
      .select()
      .from(s.variantPrices)
      .where(
        and(
          inArray(s.variantPrices.variantId, variantIds),
          inArray(s.variantPrices.currencyCode, [
            ...new Set([currency, baseCurrency]),
          ]),
        ),
      ),
    db
      .select({
        variantId: s.inventory.variantId,
        available: sql<number>`coalesce(sum(${s.inventory.onHand} - ${s.inventory.reserved}), 0)::int`,
      })
      .from(s.inventory)
      .where(inArray(s.inventory.variantId, variantIds))
      .groupBy(s.inventory.variantId),
    db
      .select()
      .from(s.productImages)
      .where(
        and(
          eq(s.productImages.productId, product.id),
          eq(s.productImages.mediaType, "image"),
        ),
      )
      .orderBy(asc(s.productImages.sort)),
    db
      .select()
      .from(s.productCategories)
      .where(eq(s.productCategories.productId, product.id)),
    db
      .select({ id: s.productRelations.relatedProductId })
      .from(s.productRelations)
      .where(eq(s.productRelations.productId, product.id))
      .orderBy(asc(s.productRelations.sort)),
    getExchangeRate(currency),
  ]);

  // Options are the variant attributes that differ between variants; a value shared by all is a fact.
  const optionCodes = [
    ...new Set(variantValues.filter((v) => v.isOption).map((v) => v.attribute)),
  ]
    .filter(
      (code) =>
        new Set(
          variantValues.filter((v) => v.attribute === code).map((v) => v.code),
        ).size > 1,
    )
    .sort(
      (a, b) =>
        (variantValues.find((v) => v.attribute === a)?.attributeSort ?? 0) -
        (variantValues.find((v) => v.attribute === b)?.attributeSort ?? 0),
    );

  const options: ProductOption[] = optionCodes.map((code) => {
    const rows = variantValues.filter((v) => v.attribute === code);
    const seen = new Map<string, (typeof rows)[number]>();
    for (const row of rows.sort((a, b) => a.valueSort - b.valueSort))
      if (!seen.has(row.code)) seen.set(row.code, row);
    const first = rows[0]!;
    return {
      code,
      kind: first.attributeKind,
      name: pick(first.attributeName, locale),
      values: [...seen.values()].map((row) => ({
        code: row.code,
        name: pick(row.name, locale),
        swatchHex: row.swatchHex,
      })),
    };
  });

  const sharedValues = variantValues.filter(
    (v) =>
      !optionCodes.includes(v.attribute) &&
      variantValues.filter((w) => w.attribute === v.attribute).length ===
        variants.length,
  );
  const factRows = [
    ...sharedValues.filter(
      (v, i, all) => all.findIndex((w) => w.attribute === v.attribute) === i,
    ),
    ...productValues,
  ].sort((a, b) => a.attributeSort - b.attributeSort);
  const facts: ProductFact[] = factRows.map((row) => ({
    code: row.attribute,
    name: pick(row.attributeName, locale),
    value: pick(row.name, locale),
    hallmark: row.hallmark,
  }));

  const visualKey = (variantId: string | null) =>
    variantId == null
      ? null
      : VISUAL_ATTRIBUTES.map(
          (code) =>
            variantValues.find(
              (v) => v.variantId === variantId && v.attribute === code,
            )?.code ?? "",
        ).join("|");

  const now = new Date();
  const views: ProductVariantView[] = variants.map((variant) => {
    const own = variantValues.filter((v) => v.variantId === variant.id);
    const metal = own.find((v) => v.attribute === "metal");
    const key = visualKey(variant.id);
    let imageIds = images
      .filter(
        (image) =>
          image.variantId == null || visualKey(image.variantId) === key,
      )
      .map((image) => image.id);
    if (imageIds.length === 0) imageIds = images.map((image) => image.id);
    return {
      id: variant.id,
      sku: variant.sku,
      values: Object.fromEntries(
        own
          .filter((v) => optionCodes.includes(v.attribute))
          .map((v) => [v.attribute, v.code]),
      ),
      price: resolveShelfPrice(
        prices.filter((row) => row.variantId === variant.id),
        currency,
        rate,
        now,
      ),
      available: Math.max(
        0,
        stock.find((row) => row.variantId === variant.id)?.available ?? 0,
      ),
      hallmark: metal?.hallmark
        ? { mark: metal.hallmark, meaning: pick(metal.name, locale) }
        : null,
      imageIds,
    };
  });

  const defaultVariant = variants.find((v) => v.isDefault) ?? variants[0]!;
  const primary = categories.find((c) => c.isPrimary) ?? categories[0];

  return {
    kind: "found",
    product: {
      id: product.id,
      sku: product.sku,
      slug: text.slug,
      slugs: Object.fromEntries(
        locales.map((code) => [
          code,
          (translations.find((row) => row.locale === code) ?? text).slug,
        ]),
      ) as Record<Locale, string>,
      title: text.title,
      subtitle: text.subtitle,
      description: text.description,
      materials: text.materialsText,
      care: text.careText,
      seoTitle: text.seoTitle,
      seoDescription: text.seoDescription,
      isNew: isNew(product.publishedAt, now),
      lowStockThreshold: product.lowStockThreshold,
      options,
      facts,
      variants: views,
      defaultVariantId: defaultVariant.id,
      images: images.map((image) => ({
        id: image.id,
        src: imageSrc(image.storageKey),
        alt: pick(image.alt, locale) || text.title,
        width: image.width,
        height: image.height,
        variantId: image.variantId,
      })),
      primaryCategoryId: primary?.categoryId ?? null,
      relatedIds: relations.map((r) => r.id),
    },
  };
}

/**
 * The variant a visitor asked for: by SKU (`?variant=`), else by option values (`?metal=…&ring_size=…`
 * from the no-script form), else the default.
 */
export function chooseVariant(
  product: ProductPage,
  query: Record<string, string | string[] | undefined>,
): ProductVariantView {
  const sku = typeof query.variant === "string" ? query.variant : undefined;
  const bySku = sku ? product.variants.find((v) => v.sku === sku) : undefined;
  if (bySku) return bySku;
  const wanted = product.options
    .map((o) => [o.code, query[o.code]] as const)
    .filter(
      (pair): pair is readonly [string, string] => typeof pair[1] === "string",
    );
  if (wanted.length > 0) {
    const scored = product.variants
      .map((variant) => ({
        variant,
        score: wanted.filter(([code, value]) => variant.values[code] === value)
          .length,
      }))
      .sort((a, b) => b.score - a.score);
    if (scored[0] && scored[0].score > 0) return scored[0].variant;
  }
  return (
    product.variants.find((v) => v.id === product.defaultVariantId) ??
    product.variants[0]!
  );
}
