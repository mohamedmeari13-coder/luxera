import "server-only";
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  ilike,
  inArray,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { getDb } from "@/db";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { defaultLocale, type Locale } from "@/i18n/config";
import { baseCurrency, type CurrencyCode } from "@/lib/money/currencies";
import {
  payableMinor,
  resolveShelfPrice,
  type ShelfPrice,
} from "@/lib/money/pricing";
import { getExchangeRate } from "./rates";
import {
  imageSrc,
  isNew,
  isPublished,
  pick,
  productPath,
  type ProductSummary,
} from "./shared";

export const sortKeys = [
  "featured",
  "newest",
  "price-asc",
  "price-desc",
] as const;
export type SortKey = (typeof sortKeys)[number];
export const isSortKey = (value: unknown): value is SortKey =>
  typeof value === "string" && (sortKeys as readonly string[]).includes(value);

/** Attribute kinds a shopper can filter by. Sizes and lengths are chosen on the product page. */
export const filterKinds = ["metal", "color", "stone"] as const;

export type ListingScope = {
  categoryIds?: string[];
  collectionId?: string;
  productIds?: string[];
  search?: string;
  excludeIds?: string[];
};

export type ListingFilters = {
  values?: Record<string, string[]>;
  inStock?: boolean;
};

export type ListingInput = {
  locale: Locale;
  currency: CurrencyCode;
  scope: ListingScope;
  filters?: ListingFilters;
  sort?: SortKey;
  page?: number;
  pageSize?: number;
};

export type Listing = {
  items: ProductSummary[];
  total: number;
  page: number;
  pageCount: number;
};

export const PAGE_SIZE = 24;
export const SEARCH_MAX_LENGTH = 80;

const p = s.products;
const pv = s.productVariants;
const vp = s.variantPrices;

const escapeLike = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Has an active variant with a base-currency price: something that can actually be sold. */
function sellable(db: Database): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(pv)
      .innerJoin(
        vp,
        and(eq(vp.variantId, pv.id), eq(vp.currencyCode, baseCurrency)),
      )
      .where(and(eq(pv.productId, p.id), eq(pv.isActive, true))),
  );
}

function scopeConditions(
  db: Database,
  scope: ListingScope,
  locale: Locale,
): SQL[] {
  const conditions: SQL[] = [];
  if (scope.categoryIds) {
    conditions.push(
      scope.categoryIds.length === 0
        ? sql`false`
        : inArray(
            p.id,
            db
              .select({ id: s.productCategories.productId })
              .from(s.productCategories)
              .where(
                inArray(s.productCategories.categoryId, scope.categoryIds),
              ),
          ),
    );
  }
  if (scope.collectionId) {
    conditions.push(
      inArray(
        p.id,
        db
          .select({ id: s.collectionProducts.productId })
          .from(s.collectionProducts)
          .where(eq(s.collectionProducts.collectionId, scope.collectionId)),
      ),
    );
  }
  if (scope.productIds)
    conditions.push(
      scope.productIds.length === 0
        ? sql`false`
        : inArray(p.id, scope.productIds),
    );
  if (scope.excludeIds && scope.excludeIds.length > 0)
    conditions.push(notInArray(p.id, scope.excludeIds));
  const query = scope.search?.trim().slice(0, SEARCH_MAX_LENGTH);
  if (query) {
    const pattern = `%${escapeLike(query)}%`;
    const t = s.productTranslations;
    conditions.push(
      or(
        ilike(p.sku, pattern),
        exists(
          db
            .select({ one: sql`1` })
            .from(pv)
            .where(and(eq(pv.productId, p.id), ilike(pv.sku, pattern))),
        ),
        exists(
          db
            .select({ one: sql`1` })
            .from(t)
            .where(
              and(
                eq(t.productId, p.id),
                inArray(t.locale, [...new Set([locale, defaultLocale])]),
                or(
                  ilike(t.title, pattern),
                  ilike(t.subtitle, pattern),
                  ilike(t.description, pattern),
                  ilike(t.materialsText, pattern),
                ),
              ),
            ),
        ),
      )!,
    );
  }
  return conditions;
}

async function filterConditions(
  db: Database,
  filters: ListingFilters | undefined,
): Promise<SQL[]> {
  const conditions: SQL[] = [];
  const wanted = Object.entries(filters?.values ?? {}).filter(
    ([, codes]) => codes.length > 0,
  );
  if (wanted.length > 0) {
    const known = await db
      .select({
        id: s.attributeValues.id,
        code: s.attributeValues.code,
        attribute: s.attributes.code,
      })
      .from(s.attributeValues)
      .innerJoin(
        s.attributes,
        eq(s.attributes.id, s.attributeValues.attributeId),
      )
      .where(
        inArray(
          s.attributes.code,
          wanted.map(([attribute]) => attribute),
        ),
      );
    for (const [attribute, codes] of wanted) {
      const ids = known
        .filter((v) => v.attribute === attribute && codes.includes(v.code))
        .map((v) => v.id);
      if (ids.length === 0) continue;
      conditions.push(
        or(
          exists(
            db
              .select({ one: sql`1` })
              .from(s.productAttributeValues)
              .where(
                and(
                  eq(s.productAttributeValues.productId, p.id),
                  inArray(s.productAttributeValues.attributeValueId, ids),
                ),
              ),
          ),
          exists(
            db
              .select({ one: sql`1` })
              .from(pv)
              .innerJoin(
                s.variantAttributeValues,
                eq(s.variantAttributeValues.variantId, pv.id),
              )
              .where(
                and(
                  eq(pv.productId, p.id),
                  eq(pv.isActive, true),
                  inArray(s.variantAttributeValues.attributeValueId, ids),
                ),
              ),
          ),
        )!,
      );
    }
  }
  if (filters?.inStock) {
    conditions.push(
      exists(
        db
          .select({ one: sql`1` })
          .from(pv)
          .innerJoin(s.inventory, eq(s.inventory.variantId, pv.id))
          .where(
            and(
              eq(pv.productId, p.id),
              eq(pv.isActive, true),
              sql`${s.inventory.onHand} - ${s.inventory.reserved} > 0`,
            ),
          ),
      ),
    );
  }
  return conditions;
}

/** The lowest price a shopper would pay today, in the base currency, for sorting. */
const lowestBasePrice = sql<number>`(
  select min(case
    when ${vp.salePriceMinor} is not null
      and (${vp.saleStartsAt} is null or ${vp.saleStartsAt} <= now())
      and (${vp.saleEndsAt} is null or ${vp.saleEndsAt} > now())
    then ${vp.salePriceMinor} else ${vp.priceMinor} end)
  from ${vp} inner join ${pv} on ${pv.id} = ${vp.variantId}
  where ${pv.productId} = ${p.id} and ${pv.isActive} and ${vp.currencyCode} = ${baseCurrency})`;

function orderFor(sort: SortKey, scope: ListingScope): SQL[] {
  switch (sort) {
    case "newest":
      return [desc(p.publishedAt), asc(p.id)];
    case "price-asc":
      return [asc(lowestBasePrice), desc(p.publishedAt), asc(p.id)];
    case "price-desc":
      return [desc(lowestBasePrice), desc(p.publishedAt), asc(p.id)];
    case "featured":
      if (scope.collectionId) {
        const cp = s.collectionProducts;
        return [
          asc(
            sql`(select ${cp.sort} from ${cp} where ${cp.collectionId} = ${scope.collectionId} and ${cp.productId} = ${p.id})`,
          ),
          asc(p.id),
        ];
      }
      return [desc(p.isFeatured), desc(p.publishedAt), asc(p.id)];
  }
}

export async function listProducts(input: ListingInput): Promise<Listing> {
  const db = await getDb();
  const where = and(
    isPublished(),
    sellable(db),
    ...scopeConditions(db, input.scope, input.locale),
    ...(await filterConditions(db, input.filters)),
  );
  const [counted] = await db.select({ total: count() }).from(p).where(where);
  const total = counted?.total ?? 0;
  const pageSize = input.pageSize ?? PAGE_SIZE;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, Math.floor(input.page ?? 1)), pageCount);
  if (total === 0) return { items: [], total, page, pageCount };

  const rows = await db
    .select({ id: p.id })
    .from(p)
    .where(where)
    .orderBy(...orderFor(input.sort ?? "featured", input.scope))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  let ids = rows.map((row) => row.id);
  if (input.scope.productIds && !input.sort) {
    const order = input.scope.productIds;
    ids = [...ids].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  }
  return {
    items: await summarize(
      db,
      ids,
      input.locale,
      input.currency,
      input.filters?.values,
    ),
    total,
    page,
    pageCount,
  };
}

/** Attributes that change how a piece looks: a card shows the picture of the variant that matches them. */
const VISUAL_ATTRIBUTES = ["metal", "color"];

/**
 * Card data for these products, in this order. With `prefer` (the shopper's filters), each card leads
 * with the first variant that matches them: its picture, its stamp, and a link that opens it.
 */
export async function summarize(
  db: Database,
  ids: string[],
  locale: Locale,
  currency: CurrencyCode,
  prefer: Record<string, string[]> = {},
): Promise<ProductSummary[]> {
  if (ids.length === 0) return [];
  const [productRows, translations, variants, rate] = await Promise.all([
    db
      .select({
        id: p.id,
        publishedAt: p.publishedAt,
        lowStockThreshold: p.lowStockThreshold,
      })
      .from(p)
      .where(inArray(p.id, ids)),
    db
      .select()
      .from(s.productTranslations)
      .where(
        and(
          inArray(s.productTranslations.productId, ids),
          inArray(s.productTranslations.locale, [
            ...new Set([locale, defaultLocale]),
          ]),
        ),
      ),
    db
      .select({
        id: pv.id,
        productId: pv.productId,
        sku: pv.sku,
        isDefault: pv.isDefault,
        sort: pv.sort,
      })
      .from(pv)
      .where(and(inArray(pv.productId, ids), eq(pv.isActive, true)))
      .orderBy(asc(pv.sort)),
    getExchangeRate(currency),
  ]);
  const variantIds = variants.map((v) => v.id);
  const [prices, stock, values, images] = await Promise.all([
    variantIds.length
      ? db
          .select()
          .from(vp)
          .where(
            and(
              inArray(vp.variantId, variantIds),
              inArray(vp.currencyCode, [...new Set([currency, baseCurrency])]),
            ),
          )
      : [],
    variantIds.length
      ? db
          .select({
            variantId: s.inventory.variantId,
            available: sql<number>`coalesce(sum(${s.inventory.onHand} - ${s.inventory.reserved}), 0)::int`,
          })
          .from(s.inventory)
          .where(inArray(s.inventory.variantId, variantIds))
          .groupBy(s.inventory.variantId)
      : [],
    variantIds.length
      ? db
          .select({
            variantId: s.variantAttributeValues.variantId,
            attribute: s.attributes.code,
            code: s.attributeValues.code,
            name: s.attributeValues.name,
            hallmark: s.attributeValues.hallmark,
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
          .where(inArray(s.variantAttributeValues.variantId, variantIds))
      : [],
    db
      .select()
      .from(s.productImages)
      .where(
        and(
          inArray(s.productImages.productId, ids),
          eq(s.productImages.mediaType, "image"),
        ),
      )
      .orderBy(asc(s.productImages.sort)),
  ]);

  const now = new Date();
  const out: ProductSummary[] = [];
  for (const id of ids) {
    const product = productRows.find((row) => row.id === id);
    if (!product) continue;
    const text =
      translations.find((t) => t.productId === id && t.locale === locale) ??
      translations.find((t) => t.productId === id);
    if (!text) continue;
    const own = variants.filter((v) => v.productId === id);
    const defaultVariant = own.find((v) => v.isDefault) ?? own[0];
    const valueOf = (variantId: string | null | undefined, attribute: string) =>
      values.find(
        (row) => row.variantId === variantId && row.attribute === attribute,
      );
    const chosen = Object.entries(prefer).filter(
      ([, codes]) => codes.length > 0,
    );
    const matching =
      chosen.length > 0
        ? [defaultVariant, ...own].find(
            (v) =>
              v &&
              chosen.every(([attribute, codes]) => {
                const value = valueOf(v.id, attribute);
                return !value || codes.includes(value.code);
              }),
          )
        : undefined;
    const lead = matching ?? defaultVariant;

    let best: ShelfPrice | null = null;
    const amounts = new Set<string>();
    for (const variant of own) {
      const price = resolveShelfPrice(
        prices.filter((row) => row.variantId === variant.id),
        currency,
        rate,
        now,
      );
      if (!price) continue;
      amounts.add(`${price.currency}:${payableMinor(price)}`);
      if (!best || payableMinor(price) < payableMinor(best)) best = price;
    }

    const available = own.reduce(
      (sum, v) =>
        sum +
        Math.max(
          0,
          stock.find((row) => row.variantId === v.id)?.available ?? 0,
        ),
      0,
    );
    const metal = valueOf(lead?.id, "metal");
    const ownImages = images.filter((i) => i.productId === id);
    const looksLikeLead = (variantId: string | null) =>
      variantId != null &&
      VISUAL_ATTRIBUTES.every(
        (attribute) =>
          valueOf(variantId, attribute)?.code ===
          valueOf(lead?.id, attribute)?.code,
      );
    const image =
      (matching && ownImages.find((i) => looksLikeLead(i.variantId))) ||
      ownImages[0];

    out.push({
      id,
      slug: text.slug,
      href:
        matching && matching !== defaultVariant
          ? `${productPath(locale, text.slug)}?variant=${encodeURIComponent(matching.sku)}`
          : productPath(locale, text.slug),
      title: text.title,
      subtitle: text.subtitle,
      image: image
        ? {
            id: image.id,
            src: imageSrc(image.storageKey),
            alt: pick(image.alt, locale),
            width: image.width,
            height: image.height,
            variantId: image.variantId,
          }
        : null,
      price: best,
      priceFrom: amounts.size > 1,
      hallmark: metal?.hallmark
        ? { mark: metal.hallmark, meaning: pick(metal.name, locale) }
        : null,
      isNew: isNew(product.publishedAt, now),
      soldOut: available === 0,
      lowStock:
        available > 0 && available <= product.lowStockThreshold
          ? available
          : null,
    });
  }
  return out;
}

export type FacetGroup = {
  code: string;
  kind: string;
  name: string;
  values: Array<{ code: string; name: string; swatchHex: string | null }>;
};

/** The metals, colors and stones found among the products in scope, for the filter panel. */
export async function getFacets(
  locale: Locale,
  scope: ListingScope,
): Promise<FacetGroup[]> {
  const db = await getDb();
  const scoped = db
    .select({ id: p.id })
    .from(p)
    .where(and(isPublished(), ...scopeConditions(db, scope, locale)));
  const fromProducts = db
    .select({ id: s.productAttributeValues.attributeValueId })
    .from(s.productAttributeValues)
    .where(inArray(s.productAttributeValues.productId, scoped));
  const fromVariants = db
    .select({ id: s.variantAttributeValues.attributeValueId })
    .from(s.variantAttributeValues)
    .innerJoin(pv, eq(pv.id, s.variantAttributeValues.variantId))
    .where(and(eq(pv.isActive, true), inArray(pv.productId, scoped)));
  const rows = await db
    .select({
      attribute: s.attributes.code,
      kind: s.attributes.kind,
      attributeName: s.attributes.name,
      code: s.attributeValues.code,
      name: s.attributeValues.name,
      swatchHex: s.attributeValues.swatchHex,
    })
    .from(s.attributeValues)
    .innerJoin(s.attributes, eq(s.attributes.id, s.attributeValues.attributeId))
    .where(
      and(
        eq(s.attributes.isFilterable, true),
        inArray(s.attributes.kind, [...filterKinds]),
        or(
          inArray(s.attributeValues.id, fromProducts),
          inArray(s.attributeValues.id, fromVariants),
        ),
      ),
    )
    .orderBy(asc(s.attributes.sort), asc(s.attributeValues.sort));

  const groups: FacetGroup[] = [];
  for (const row of rows) {
    let group = groups.find((g) => g.code === row.attribute);
    if (!group) {
      group = {
        code: row.attribute,
        kind: row.kind,
        name: pick(row.attributeName, locale),
        values: [],
      };
      groups.push(group);
    }
    group.values.push({
      code: row.code,
      name: pick(row.name, locale),
      swatchHex: row.swatchHex,
    });
  }
  return groups.filter((group) => group.values.length > 1);
}
