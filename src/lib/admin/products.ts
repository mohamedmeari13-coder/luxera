import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { taxClasses } from "@/db/schema/catalog";
import { locales, type Locale } from "@/i18n/config";
import { auditStaff } from "@/lib/audit";
import { baseCurrency, currencyCodes } from "@/lib/money/currencies";

/*
 * The catalogue as staff edit it. Every change is checked here (not only in the forms), written in
 * one transaction where it touches several tables, and recorded in the audit log with what changed.
 * A product sold even once is never deleted (its orders, reviews and stock history point at it):
 * it is archived instead, which takes it out of the shop and keeps everything else.
 */

export class CatalogRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CatalogRefused";
  }
}

export type ProductStatus = (typeof s.productStatuses)[number];
export type TaxClass = (typeof taxClasses)[number];

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SKU = /^[A-Za-z0-9][A-Za-z0-9._-]{1,47}$/;

/** "Twin Band Ring" → "twin-band-ring". Letters outside a–z are dropped (slugs are Latin in every language). */
export function slugify(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
}

async function uniqueSlug(
  db: Database,
  locale: Locale,
  wanted: string,
  productId: string | null,
): Promise<string> {
  const base = wanted || "piece";
  for (let n = 1; n < 100; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    const [taken] = await db
      .select({ id: s.productTranslations.productId })
      .from(s.productTranslations)
      .where(
        and(
          eq(s.productTranslations.locale, locale),
          eq(s.productTranslations.slug, slug),
          productId
            ? ne(s.productTranslations.productId, productId)
            : undefined,
        ),
      );
    if (!taken) return slug;
  }
  throw new CatalogRefused("Choose another web address for this piece.");
}

// ---------------------------------------------------------------- listing

export type ProductListItem = {
  id: string;
  sku: string;
  title: string;
  status: ProductStatus;
  isFeatured: boolean;
  category: string | null;
  variants: number;
  available: number;
  priceFromMinor: number | null;
  priceToMinor: number | null;
  imageKey: string | null;
  updatedAt: Date;
};

export const PAGE_SIZE = 25;

/**
 * The listed product's id, written out with its table name: inside a sub-select over another table
 * that also has an "id", a bare "id" would mean that table's.
 */
const productIdRef = sql.raw('"products"."id"');

export async function listProducts(
  db: Database,
  filter: {
    q?: string;
    status?: ProductStatus | "all";
    categoryId?: string;
    page?: number;
  },
): Promise<{ items: ProductListItem[]; total: number; pages: number }> {
  const conditions: SQL[] = [];
  if (filter.status && filter.status !== "all")
    conditions.push(eq(s.products.status, filter.status));
  const q = filter.q?.trim();
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conditions.push(
      or(
        ilike(s.products.sku, like),
        ilike(s.products.barcode, like),
        sql`EXISTS (SELECT 1 FROM ${s.productTranslations} WHERE ${s.productTranslations.productId} = ${productIdRef} AND ${s.productTranslations.title} ILIKE ${like})`,
        sql`EXISTS (SELECT 1 FROM ${s.productVariants} WHERE ${s.productVariants.productId} = ${productIdRef} AND (${s.productVariants.sku} ILIKE ${like} OR ${s.productVariants.barcode} ILIKE ${like}))`,
      )!,
    );
  }
  if (filter.categoryId)
    conditions.push(
      sql`EXISTS (SELECT 1 FROM ${s.productCategories} WHERE ${s.productCategories.productId} = ${productIdRef} AND ${s.productCategories.categoryId} = ${filter.categoryId})`,
    );
  const where = conditions.length ? and(...conditions) : undefined;
  const [count] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.products)
    .where(where);
  const total = count?.n ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(Math.max(1, filter.page ?? 1), pages);
  const rows = await db
    .select({
      id: s.products.id,
      sku: s.products.sku,
      status: s.products.status,
      isFeatured: s.products.isFeatured,
      updatedAt: s.products.updatedAt,
      title: sql<string>`coalesce((SELECT ${s.productTranslations.title} FROM ${s.productTranslations} WHERE ${s.productTranslations.productId} = ${productIdRef} AND ${s.productTranslations.locale} = 'en'), ${s.products.sku})`,
      category: sql<
        string | null
      >`(SELECT ct.name FROM ${s.productCategories} pc JOIN ${s.categoryTranslations} ct ON ct.category_id = pc.category_id AND ct.locale = 'en' WHERE pc.product_id = ${productIdRef} AND pc.is_primary LIMIT 1)`,
      variants: sql<number>`(SELECT count(*) FROM ${s.productVariants} WHERE ${s.productVariants.productId} = ${productIdRef})::int`,
      available: sql<number>`(SELECT coalesce(sum(i.on_hand - i.reserved), 0) FROM ${s.inventory} i JOIN ${s.productVariants} v ON v.id = i.variant_id WHERE v.product_id = ${productIdRef} AND v.is_active)::int`,
      priceFrom: sql<
        number | null
      >`(SELECT min(vp.price_minor) FROM ${s.variantPrices} vp JOIN ${s.productVariants} v ON v.id = vp.variant_id WHERE v.product_id = ${productIdRef} AND v.is_active AND vp.currency_code = ${baseCurrency})`,
      priceTo: sql<
        number | null
      >`(SELECT max(vp.price_minor) FROM ${s.variantPrices} vp JOIN ${s.productVariants} v ON v.id = vp.variant_id WHERE v.product_id = ${productIdRef} AND v.is_active AND vp.currency_code = ${baseCurrency})`,
      imageKey: sql<
        string | null
      >`(SELECT ${s.productImages.storageKey} FROM ${s.productImages} WHERE ${s.productImages.productId} = ${productIdRef} AND ${s.productImages.mediaType} = 'image' ORDER BY ${s.productImages.sort}, ${s.productImages.createdAt} LIMIT 1)`,
    })
    .from(s.products)
    .where(where)
    .orderBy(desc(s.products.updatedAt), asc(s.products.sku))
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE);
  return {
    total,
    pages,
    items: rows.map((row) => ({
      ...row,
      priceFromMinor: row.priceFrom,
      priceToMinor: row.priceTo,
    })),
  };
}

// ---------------------------------------------------------------- one product

type ProductRow = typeof s.products.$inferSelect;
type TranslationRow = typeof s.productTranslations.$inferSelect;
type PriceRow = typeof s.variantPrices.$inferSelect;

export type VariantEditor = typeof s.productVariants.$inferSelect & {
  optionValueIds: string[];
  prices: PriceRow[];
  onHand: number;
  reserved: number;
};

export type ProductEditor = {
  product: ProductRow;
  texts: Partial<Record<Locale, TranslationRow>>;
  categoryIds: string[];
  primaryCategoryId: string | null;
  factValueIds: string[];
  tags: string[];
  variants: VariantEditor[];
  images: Array<typeof s.productImages.$inferSelect>;
  sold: boolean;
};

export async function loadProductEditor(
  db: Database,
  productId: string,
): Promise<ProductEditor | null> {
  if (!/^[0-9a-f-]{36}$/i.test(productId)) return null;
  const [product] = await db
    .select()
    .from(s.products)
    .where(eq(s.products.id, productId));
  if (!product) return null;
  const [texts, categories, facts, tags, variants, images, sold] =
    await Promise.all([
      db
        .select()
        .from(s.productTranslations)
        .where(eq(s.productTranslations.productId, productId)),
      db
        .select()
        .from(s.productCategories)
        .where(eq(s.productCategories.productId, productId))
        .orderBy(desc(s.productCategories.isPrimary)),
      db
        .select({ id: s.productAttributeValues.attributeValueId })
        .from(s.productAttributeValues)
        .where(eq(s.productAttributeValues.productId, productId)),
      db
        .select({ code: s.tags.code })
        .from(s.productTags)
        .innerJoin(s.tags, eq(s.tags.id, s.productTags.tagId))
        .where(eq(s.productTags.productId, productId))
        .orderBy(asc(s.tags.code)),
      db
        .select()
        .from(s.productVariants)
        .where(eq(s.productVariants.productId, productId))
        .orderBy(asc(s.productVariants.sort), asc(s.productVariants.sku)),
      db
        .select()
        .from(s.productImages)
        .where(eq(s.productImages.productId, productId))
        .orderBy(asc(s.productImages.sort), asc(s.productImages.createdAt)),
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(s.orderItems)
        .where(eq(s.orderItems.productId, productId)),
    ]);
  const variantIds = variants.map((variant) => variant.id);
  const [options, prices, stock] = variantIds.length
    ? await Promise.all([
        db
          .select()
          .from(s.variantAttributeValues)
          .where(inArray(s.variantAttributeValues.variantId, variantIds)),
        db
          .select()
          .from(s.variantPrices)
          .where(inArray(s.variantPrices.variantId, variantIds)),
        db
          .select({
            variantId: s.inventory.variantId,
            onHand: sql<number>`sum(${s.inventory.onHand})::int`,
            reserved: sql<number>`sum(${s.inventory.reserved})::int`,
          })
          .from(s.inventory)
          .where(inArray(s.inventory.variantId, variantIds))
          .groupBy(s.inventory.variantId),
      ])
    : [[], [], []];
  return {
    product,
    texts: Object.fromEntries(texts.map((text) => [text.locale, text])),
    categoryIds: categories.map((row) => row.categoryId),
    primaryCategoryId:
      categories.find((row) => row.isPrimary)?.categoryId ?? null,
    factValueIds: facts.map((row) => row.id),
    tags: tags.map((row) => row.code),
    variants: variants.map((variant) => {
      const held = stock.find((row) => row.variantId === variant.id);
      return {
        ...variant,
        optionValueIds: options
          .filter((row) => row.variantId === variant.id)
          .map((row) => row.attributeValueId),
        prices: prices
          .filter((row) => row.variantId === variant.id)
          .sort(
            (a, b) =>
              currencyCodes.indexOf(a.currencyCode as never) -
              currencyCodes.indexOf(b.currencyCode as never),
          ),
        onHand: held?.onHand ?? 0,
        reserved: held?.reserved ?? 0,
      };
    }),
    images,
    sold: (sold[0]?.n ?? 0) > 0,
  };
}

/** Everything the editor offers to choose from: categories, attributes and their values, countries. */
export async function catalogChoices(db: Database) {
  const [categories, attributes, values, countries] = await Promise.all([
    db
      .select({
        id: s.categories.id,
        code: s.categories.code,
        parentId: s.categories.parentId,
        isActive: s.categories.isActive,
        name: sql<string>`coalesce((SELECT name FROM ${s.categoryTranslations} WHERE category_id = ${s.categories.id} AND locale = 'en'), ${s.categories.code})`,
      })
      .from(s.categories)
      .orderBy(asc(s.categories.sort), asc(s.categories.code)),
    db.select().from(s.attributes).orderBy(asc(s.attributes.sort)),
    db
      .select()
      .from(s.attributeValues)
      .orderBy(asc(s.attributeValues.sort), asc(s.attributeValues.code)),
    db
      .select({ code: s.countries.code })
      .from(s.countries)
      .orderBy(asc(s.countries.code)),
  ]);
  return {
    categories,
    attributes: attributes.map((attribute) => ({
      ...attribute,
      values: values.filter((value) => value.attributeId === attribute.id),
    })),
    countries: countries.map((row) => row.code),
  };
}

// ---------------------------------------------------------------- saving

export type ProductDetailsInput = {
  sku: string;
  barcode: string | null;
  isFeatured: boolean;
  isGiftable: boolean;
  countryOfOrigin: string | null;
  hsCode: string | null;
  taxClass: TaxClass;
  weightGrams: number | null;
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
  lowStockThreshold: number;
};

function checkDetails(input: ProductDetailsInput) {
  if (!SKU.test(input.sku))
    throw new CatalogRefused(
      "The product code (SKU) uses letters, numbers, dots, dashes or underscores, 2 to 48 characters.",
    );
  if (input.barcode && !/^[0-9A-Za-z-]{6,32}$/.test(input.barcode))
    throw new CatalogRefused("The barcode is 6 to 32 letters or numbers.");
  if (input.hsCode && !/^[0-9]{6,10}$/.test(input.hsCode))
    throw new CatalogRefused(
      "The customs (HS) code is 6 to 10 digits, for example 711311 for silver jewellery.",
    );
  if (!taxClasses.includes(input.taxClass))
    throw new CatalogRefused("Choose a tax class.");
  for (const value of [
    input.weightGrams,
    input.lengthMm,
    input.widthMm,
    input.heightMm,
  ])
    if (
      value !== null &&
      (!Number.isInteger(value) || value <= 0 || value > 1_000_000)
    )
      throw new CatalogRefused("Weights and sizes are whole numbers above 0.");
  if (
    !Number.isInteger(input.lowStockThreshold) ||
    input.lowStockThreshold < 0 ||
    input.lowStockThreshold > 10_000
  )
    throw new CatalogRefused(
      "The low-stock alert is a whole number, 0 or more.",
    );
}

async function skuTaken(
  db: Database,
  sku: string,
  except: { productId?: string; variantId?: string },
): Promise<boolean> {
  const [product] = await db
    .select({ id: s.products.id })
    .from(s.products)
    .where(
      and(
        sql`lower(${s.products.sku}) = lower(${sku})`,
        except.productId ? ne(s.products.id, except.productId) : undefined,
      ),
    );
  const [variant] = await db
    .select({
      id: s.productVariants.id,
      productId: s.productVariants.productId,
    })
    .from(s.productVariants)
    .where(
      and(
        sql`lower(${s.productVariants.sku}) = lower(${sku})`,
        except.variantId
          ? ne(s.productVariants.id, except.variantId)
          : undefined,
      ),
    );
  // A product's code may equal its own single variant's code.
  return Boolean(
    product || (variant && variant.productId !== except.productId),
  );
}

/** A new draft product with its English name, one variant with the same code, and no stock. */
export async function createProduct(
  db: Database,
  input: { title: string; sku: string; categoryId: string | null },
  actorUserId: string,
): Promise<string> {
  const title = input.title.trim().slice(0, 140);
  if (!title) throw new CatalogRefused("Give the piece a name.");
  const sku = input.sku.trim().toUpperCase();
  checkDetails({
    sku,
    barcode: null,
    isFeatured: false,
    isGiftable: true,
    countryOfOrigin: null,
    hsCode: null,
    taxClass: "standard",
    weightGrams: null,
    lengthMm: null,
    widthMm: null,
    heightMm: null,
    lowStockThreshold: 3,
  });
  if (await skuTaken(db, sku, {}))
    throw new CatalogRefused(
      `The code ${sku} is already used by another piece.`,
    );
  const slug = await uniqueSlug(db, "en", slugify(title), null);
  const id = await db.transaction(async (tx) => {
    const [product] = await tx
      .insert(s.products)
      .values({ sku })
      .returning({ id: s.products.id });
    await tx.insert(s.productTranslations).values({
      productId: product!.id,
      locale: "en",
      title,
      slug,
      description: "",
    });
    const [variant] = await tx
      .insert(s.productVariants)
      .values({ productId: product!.id, sku, isDefault: true })
      .returning({ id: s.productVariants.id });
    await tx
      .insert(s.inventory)
      .values({ variantId: variant!.id, locationCode: "main" });
    if (input.categoryId)
      await tx.insert(s.productCategories).values({
        productId: product!.id,
        categoryId: input.categoryId,
        isPrimary: true,
      });
    return product!.id;
  });
  await auditStaff(db, {
    action: "product.created",
    actorUserId,
    entityType: "product",
    entityId: id,
    after: { sku, title },
  });
  return id;
}

export async function saveProductDetails(
  db: Database,
  productId: string,
  input: ProductDetailsInput,
  actorUserId: string,
): Promise<void> {
  const sku = input.sku.trim().toUpperCase();
  const next = { ...input, sku };
  checkDetails(next);
  const [before] = await db
    .select()
    .from(s.products)
    .where(eq(s.products.id, productId));
  if (!before) throw new CatalogRefused("This piece no longer exists.");
  if (await skuTaken(db, sku, { productId }))
    throw new CatalogRefused(
      `The code ${sku} is already used by another piece.`,
    );
  if (input.barcode) {
    const [clash] = await db
      .select({ id: s.products.id })
      .from(s.products)
      .where(
        and(
          eq(s.products.barcode, input.barcode),
          ne(s.products.id, productId),
        ),
      );
    if (clash)
      throw new CatalogRefused("Another piece already has this barcode.");
  }
  if (input.countryOfOrigin) {
    const [country] = await db
      .select({ code: s.countries.code })
      .from(s.countries)
      .where(eq(s.countries.code, input.countryOfOrigin));
    if (!country)
      throw new CatalogRefused(
        "Choose the country it was made in from the list.",
      );
  }
  await db
    .update(s.products)
    .set({ ...next, updatedAt: sql`now()` })
    .where(eq(s.products.id, productId));
  const changed = Object.fromEntries(
    Object.entries(next).filter(
      ([key, value]) => before[key as keyof ProductRow] !== value,
    ),
  );
  if (Object.keys(changed).length)
    await auditStaff(db, {
      action: "product.details_changed",
      actorUserId,
      entityType: "product",
      entityId: productId,
      before: Object.fromEntries(
        Object.keys(changed).map((key) => [
          key,
          before[key as keyof ProductRow],
        ]),
      ),
      after: changed,
    });
}

export type ProductTextInput = {
  title: string;
  slug: string;
  subtitle: string;
  description: string;
  materialsText: string;
  careText: string;
  seoTitle: string;
  seoDescription: string;
};

/**
 * The words of one language. English is required; leaving the Arabic or Hebrew name empty removes
 * that language's text, and the shop then shows the English.
 */
export async function saveProductText(
  db: Database,
  productId: string,
  locale: Locale,
  input: ProductTextInput,
  actorUserId: string,
): Promise<void> {
  if (!locales.includes(locale)) throw new CatalogRefused("Unknown language.");
  const title = input.title.trim().slice(0, 140);
  const [product] = await db
    .select({ id: s.products.id, status: s.products.status })
    .from(s.products)
    .where(eq(s.products.id, productId));
  if (!product) throw new CatalogRefused("This piece no longer exists.");
  if (!title) {
    if (locale === "en")
      throw new CatalogRefused("The English name is required.");
    await db
      .delete(s.productTranslations)
      .where(
        and(
          eq(s.productTranslations.productId, productId),
          eq(s.productTranslations.locale, locale),
        ),
      );
    await auditStaff(db, {
      action: "product.text_removed",
      actorUserId,
      entityType: "product",
      entityId: productId,
      after: { locale },
    });
    return;
  }
  if (
    locale === "en" &&
    product.status === "active" &&
    !input.description.trim()
  )
    throw new CatalogRefused(
      "A piece in the shop needs an English description.",
    );
  const wanted = slugify(input.slug.trim() || title);
  if (!wanted || !SLUG.test(wanted))
    throw new CatalogRefused(
      "The web address uses lowercase Latin letters, numbers and dashes.",
    );
  const slug = await uniqueSlug(db, locale, wanted, productId);
  const clean = (text: string, max: number) =>
    text.trim().slice(0, max) || null;
  const row = {
    title,
    slug,
    subtitle: clean(input.subtitle, 200),
    description: input.description.trim().slice(0, 5000),
    materialsText: clean(input.materialsText, 2000),
    careText: clean(input.careText, 2000),
    seoTitle: clean(input.seoTitle, 70),
    seoDescription: clean(input.seoDescription, 170),
  };
  await db
    .insert(s.productTranslations)
    .values({ productId, locale, ...row })
    .onConflictDoUpdate({
      target: [s.productTranslations.productId, s.productTranslations.locale],
      set: row,
    });
  await db
    .update(s.products)
    .set({ updatedAt: sql`now()` })
    .where(eq(s.products.id, productId));
  await auditStaff(db, {
    action: "product.text_changed",
    actorUserId,
    entityType: "product",
    entityId: productId,
    after: { locale, title, slug },
  });
}

export async function setProductCategories(
  db: Database,
  productId: string,
  categoryIds: string[],
  primaryId: string | null,
  actorUserId: string,
): Promise<void> {
  const ids = [...new Set(categoryIds)];
  const primary =
    primaryId && ids.includes(primaryId) ? primaryId : (ids[0] ?? null);
  if (ids.length) {
    const known = await db
      .select({ id: s.categories.id })
      .from(s.categories)
      .where(inArray(s.categories.id, ids));
    if (known.length !== ids.length)
      throw new CatalogRefused("One of the categories no longer exists.");
  }
  await db.transaction(async (tx) => {
    await tx
      .delete(s.productCategories)
      .where(eq(s.productCategories.productId, productId));
    if (ids.length)
      await tx.insert(s.productCategories).values(
        ids.map((categoryId, sort) => ({
          productId,
          categoryId,
          isPrimary: categoryId === primary,
          sort,
        })),
      );
    await tx
      .update(s.products)
      .set({ updatedAt: sql`now()` })
      .where(eq(s.products.id, productId));
  });
  await auditStaff(db, {
    action: "product.categories_changed",
    actorUserId,
    entityType: "product",
    entityId: productId,
    after: { categoryIds: ids, primaryId: primary },
  });
}

/** Product-wide facts used by the shop's filters: stone, style, material. */
export async function setProductFacts(
  db: Database,
  productId: string,
  valueIds: string[],
  actorUserId: string,
): Promise<void> {
  const ids = [...new Set(valueIds)];
  if (ids.length) {
    const known = await db
      .select({ id: s.attributeValues.id })
      .from(s.attributeValues)
      .where(inArray(s.attributeValues.id, ids));
    if (known.length !== ids.length)
      throw new CatalogRefused("One of the chosen values no longer exists.");
  }
  await db.transaction(async (tx) => {
    await tx
      .delete(s.productAttributeValues)
      .where(eq(s.productAttributeValues.productId, productId));
    if (ids.length)
      await tx
        .insert(s.productAttributeValues)
        .values(
          ids.map((attributeValueId) => ({ productId, attributeValueId })),
        );
  });
  await auditStaff(db, {
    action: "product.facts_changed",
    actorUserId,
    entityType: "product",
    entityId: productId,
    after: { valueIds: ids },
  });
}

/** Tags by name, e.g. "gift, bridal". New tags are made as needed. */
export async function setProductTags(
  db: Database,
  productId: string,
  names: string[],
  actorUserId: string,
): Promise<void> {
  const wanted = [
    ...new Map(
      names
        .map((name) => name.trim().slice(0, 40))
        .filter(Boolean)
        .map((name) => [slugify(name), name] as const)
        .filter(([code]) => code),
    ),
  ].slice(0, 20);
  await db.transaction(async (tx) => {
    const ids: string[] = [];
    for (const [code, name] of wanted) {
      const [tag] = await tx
        .insert(s.tags)
        .values({ code, name: { en: name } })
        .onConflictDoUpdate({ target: s.tags.code, set: { code } })
        .returning({ id: s.tags.id });
      ids.push(tag!.id);
    }
    await tx
      .delete(s.productTags)
      .where(eq(s.productTags.productId, productId));
    if (ids.length)
      await tx
        .insert(s.productTags)
        .values(ids.map((tagId) => ({ productId, tagId })));
  });
  await auditStaff(db, {
    action: "product.tags_changed",
    actorUserId,
    entityType: "product",
    entityId: productId,
    after: { tags: wanted.map(([code]) => code) },
  });
}

/** What still stops a piece from going into the shop. Empty when it can be published. */
export async function publishProblems(
  db: Database,
  productId: string,
): Promise<string[]> {
  const editor = await loadProductEditor(db, productId);
  if (!editor) return ["This piece no longer exists."];
  const problems: string[] = [];
  const en = editor.texts.en;
  if (!en?.title) problems.push("Add the English name.");
  if (!en?.description?.trim()) problems.push("Add the English description.");
  const sellable = editor.variants.filter(
    (variant) =>
      variant.isActive &&
      variant.prices.some(
        (price) => price.currencyCode === baseCurrency && price.priceMinor > 0,
      ),
  );
  if (sellable.length === 0)
    problems.push(
      `Give at least one active variant a price in ${baseCurrency}.`,
    );
  if (!editor.primaryCategoryId) problems.push("Choose a category.");
  if (!editor.images.some((image) => image.mediaType === "image"))
    problems.push("Add at least one photo.");
  return problems;
}

export async function setProductStatus(
  db: Database,
  productId: string,
  status: ProductStatus,
  actorUserId: string,
): Promise<void> {
  const [before] = await db
    .select({ status: s.products.status, publishedAt: s.products.publishedAt })
    .from(s.products)
    .where(eq(s.products.id, productId));
  if (!before) throw new CatalogRefused("This piece no longer exists.");
  if (before.status === status) return;
  if (status === "active") {
    const problems = await publishProblems(db, productId);
    if (problems.length)
      throw new CatalogRefused(`Not yet: ${problems.join(" ")}`);
  }
  await db
    .update(s.products)
    .set({
      status,
      publishedAt:
        status === "active"
          ? (before.publishedAt ?? sql`now()`)
          : before.publishedAt,
      updatedAt: sql`now()`,
    })
    .where(eq(s.products.id, productId));
  await auditStaff(db, {
    action: "product.status_changed",
    actorUserId,
    entityType: "product",
    entityId: productId,
    before: { status: before.status },
    after: { status },
  });
}

/** Deletes a piece never ordered and never reviewed; anything else is archived instead. */
export async function deleteProduct(
  db: Database,
  productId: string,
  actorUserId: string,
): Promise<void> {
  const editor = await loadProductEditor(db, productId);
  if (!editor) return;
  if (editor.sold)
    throw new CatalogRefused(
      "This piece has been ordered, so its history must stay. Archive it instead: it leaves the shop and its orders keep their details.",
    );
  const [reviews] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.reviews)
    .where(eq(s.reviews.productId, productId));
  if ((reviews?.n ?? 0) > 0)
    throw new CatalogRefused(
      "This piece has customer reviews. Archive it instead, so the reviews are kept.",
    );
  await db.delete(s.products).where(eq(s.products.id, productId));
  await auditStaff(db, {
    action: "product.deleted",
    actorUserId,
    entityType: "product",
    entityId: productId,
    before: { sku: editor.product.sku, title: editor.texts.en?.title },
  });
}

// ---------------------------------------------------------------- variants and prices

export type PriceInput = {
  currency: string;
  priceMinor: number;
  salePriceMinor: number | null;
  saleStartsAt: Date | null;
  saleEndsAt: Date | null;
};

export type VariantInput = {
  sku: string;
  barcode: string | null;
  /** undefined leaves the cost as it is (staff who may not see costs). */
  costMinor?: number | null;
  weightGrams: number | null;
  isActive: boolean;
  isDefault: boolean;
  optionValueIds: string[];
  prices: PriceInput[];
};

function checkPrices(prices: PriceInput[]) {
  const seen = new Set<string>();
  for (const price of prices) {
    if (!currencyCodes.includes(price.currency as never))
      throw new CatalogRefused(
        `${price.currency} is not one of the store's currencies.`,
      );
    if (seen.has(price.currency))
      throw new CatalogRefused(`${price.currency} is given twice.`);
    seen.add(price.currency);
    if (!Number.isSafeInteger(price.priceMinor) || price.priceMinor <= 0)
      throw new CatalogRefused(`The ${price.currency} price must be above 0.`);
    if (price.salePriceMinor !== null) {
      if (
        !Number.isSafeInteger(price.salePriceMinor) ||
        price.salePriceMinor <= 0 ||
        price.salePriceMinor >= price.priceMinor
      )
        throw new CatalogRefused(
          `The ${price.currency} sale price must be above 0 and below the normal price.`,
        );
    } else if (price.saleStartsAt || price.saleEndsAt)
      throw new CatalogRefused(
        `Give a ${price.currency} sale price, or leave its sale dates empty.`,
      );
    if (
      price.saleStartsAt &&
      price.saleEndsAt &&
      price.saleStartsAt >= price.saleEndsAt
    )
      throw new CatalogRefused(
        `The ${price.currency} sale must end after it starts.`,
      );
  }
}

/** Creates or edits a variant with its options and its prices in each currency. */
export async function saveVariant(
  db: Database,
  productId: string,
  variantId: string | null,
  input: VariantInput,
  actorUserId: string,
): Promise<string> {
  const sku = input.sku.trim().toUpperCase();
  if (!SKU.test(sku))
    throw new CatalogRefused(
      "The variant code (SKU) uses letters, numbers, dots, dashes or underscores, 2 to 48 characters.",
    );
  if (input.barcode && !/^[0-9A-Za-z-]{6,32}$/.test(input.barcode))
    throw new CatalogRefused("The barcode is 6 to 32 letters or numbers.");
  if (
    input.costMinor !== undefined &&
    input.costMinor !== null &&
    (!Number.isSafeInteger(input.costMinor) || input.costMinor < 0)
  )
    throw new CatalogRefused("The cost is 0 or more.");
  if (
    input.weightGrams !== null &&
    (!Number.isInteger(input.weightGrams) || input.weightGrams <= 0)
  )
    throw new CatalogRefused("The weight is a whole number of grams above 0.");
  checkPrices(input.prices);
  const [product] = await db
    .select({ id: s.products.id, status: s.products.status })
    .from(s.products)
    .where(eq(s.products.id, productId));
  if (!product) throw new CatalogRefused("This piece no longer exists.");
  if (await skuTaken(db, sku, { variantId: variantId ?? undefined, productId }))
    throw new CatalogRefused(
      `The code ${sku} is already used by another piece.`,
    );

  // Options: at most one value per attribute, and only attributes meant for variants.
  const optionIds = [...new Set(input.optionValueIds)];
  if (optionIds.length) {
    const values = await db
      .select({
        id: s.attributeValues.id,
        attributeId: s.attributeValues.attributeId,
        isOption: s.attributes.isVariantOption,
      })
      .from(s.attributeValues)
      .innerJoin(
        s.attributes,
        eq(s.attributes.id, s.attributeValues.attributeId),
      )
      .where(inArray(s.attributeValues.id, optionIds));
    if (values.length !== optionIds.length || values.some((v) => !v.isOption))
      throw new CatalogRefused("One of the options is not a variant option.");
    if (new Set(values.map((v) => v.attributeId)).size !== values.length)
      throw new CatalogRefused("Choose one value per option.");
  }

  const id = await db.transaction(async (tx) => {
    const siblings = await tx
      .select({
        id: s.productVariants.id,
        isDefault: s.productVariants.isDefault,
        sort: s.productVariants.sort,
      })
      .from(s.productVariants)
      .where(eq(s.productVariants.productId, productId));
    const others = siblings.filter((v) => v.id !== variantId);
    const makeDefault = input.isDefault || !others.some((v) => v.isDefault);
    if (makeDefault)
      await tx
        .update(s.productVariants)
        .set({ isDefault: false })
        .where(
          and(
            eq(s.productVariants.productId, productId),
            variantId ? ne(s.productVariants.id, variantId) : undefined,
          ),
        );
    const values = {
      sku,
      barcode: input.barcode,
      weightGrams: input.weightGrams,
      isActive: input.isActive || makeDefault,
      isDefault: makeDefault,
      updatedAt: sql`now()`,
      ...(input.costMinor !== undefined ? { costMinor: input.costMinor } : {}),
    };
    let saved: string;
    if (variantId) {
      const [row] = await tx
        .update(s.productVariants)
        .set(values)
        .where(
          and(
            eq(s.productVariants.id, variantId),
            eq(s.productVariants.productId, productId),
          ),
        )
        .returning({ id: s.productVariants.id });
      if (!row) throw new CatalogRefused("This variant no longer exists.");
      saved = row.id;
    } else {
      const [row] = await tx
        .insert(s.productVariants)
        .values({
          productId,
          ...values,
          sort: Math.max(0, ...siblings.map((v) => v.sort)) + 1,
        })
        .returning({ id: s.productVariants.id });
      saved = row!.id;
      await tx
        .insert(s.inventory)
        .values({ variantId: saved, locationCode: "main" });
    }
    await tx
      .delete(s.variantAttributeValues)
      .where(eq(s.variantAttributeValues.variantId, saved));
    if (optionIds.length)
      await tx.insert(s.variantAttributeValues).values(
        optionIds.map((attributeValueId) => ({
          variantId: saved,
          attributeValueId,
        })),
      );
    await tx
      .delete(s.variantPrices)
      .where(eq(s.variantPrices.variantId, saved));
    if (input.prices.length)
      await tx.insert(s.variantPrices).values(
        input.prices.map((price) => ({
          variantId: saved,
          currencyCode: price.currency,
          priceMinor: price.priceMinor,
          salePriceMinor: price.salePriceMinor,
          saleStartsAt: price.saleStartsAt,
          saleEndsAt: price.saleEndsAt,
        })),
      );
    // A piece in the shop must keep something to sell.
    if (product.status === "active") {
      const [sellable] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(s.productVariants)
        .innerJoin(
          s.variantPrices,
          and(
            eq(s.variantPrices.variantId, s.productVariants.id),
            eq(s.variantPrices.currencyCode, baseCurrency),
          ),
        )
        .where(
          and(
            eq(s.productVariants.productId, productId),
            eq(s.productVariants.isActive, true),
          ),
        );
      if ((sellable?.n ?? 0) === 0)
        throw new CatalogRefused(
          `A piece in the shop needs at least one active variant with a ${baseCurrency} price. Move it to drafts first.`,
        );
    }
    await tx
      .update(s.products)
      .set({ updatedAt: sql`now()` })
      .where(eq(s.products.id, productId));
    return saved;
  });
  await auditStaff(db, {
    action: variantId ? "variant.changed" : "variant.created",
    actorUserId,
    entityType: "variant",
    entityId: id,
    after: {
      productId,
      sku,
      isActive: input.isActive,
      prices: input.prices.map((p) => ({
        currency: p.currency,
        price: p.priceMinor,
        sale: p.salePriceMinor,
      })),
      ...(input.costMinor !== undefined ? { costMinor: input.costMinor } : {}),
    },
  });
  return id;
}

/** Deletes a variant never ordered (it is switched off otherwise). The last variant stays. */
export async function deleteVariant(
  db: Database,
  variantId: string,
  actorUserId: string,
): Promise<void> {
  const [variant] = await db
    .select()
    .from(s.productVariants)
    .where(eq(s.productVariants.id, variantId));
  if (!variant) return;
  const [ordered] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.orderItems)
    .where(eq(s.orderItems.variantId, variantId));
  if ((ordered?.n ?? 0) > 0)
    throw new CatalogRefused(
      "This variant has been ordered, so it stays. Switch it off instead: it leaves the shop.",
    );
  const [count] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.productVariants)
    .where(eq(s.productVariants.productId, variant.productId));
  if ((count?.n ?? 0) <= 1)
    throw new CatalogRefused("A piece keeps at least one variant.");
  await db.transaction(async (tx) => {
    await tx
      .delete(s.productVariants)
      .where(eq(s.productVariants.id, variantId));
    if (variant.isDefault) {
      const [next] = await tx
        .select({ id: s.productVariants.id })
        .from(s.productVariants)
        .where(eq(s.productVariants.productId, variant.productId))
        .orderBy(asc(s.productVariants.sort))
        .limit(1);
      if (next)
        await tx
          .update(s.productVariants)
          .set({ isDefault: true, isActive: true })
          .where(eq(s.productVariants.id, next.id));
    }
  });
  await auditStaff(db, {
    action: "variant.deleted",
    actorUserId,
    entityType: "variant",
    entityId: variantId,
    before: { productId: variant.productId, sku: variant.sku },
  });
}

// ---------------------------------------------------------------- photos

export async function addProductImage(
  db: Database,
  productId: string,
  media: { id: string; width: number; height: number },
  actorUserId: string,
): Promise<string> {
  const [last] = await db
    .select({
      sort: sql<number>`coalesce(max(${s.productImages.sort}), -1)::int`,
    })
    .from(s.productImages)
    .where(eq(s.productImages.productId, productId));
  const [image] = await db
    .insert(s.productImages)
    .values({
      productId,
      storageKey: media.id,
      width: media.width,
      height: media.height,
      sort: (last?.sort ?? -1) + 1,
    })
    .returning({ id: s.productImages.id });
  await db
    .update(s.products)
    .set({ updatedAt: sql`now()` })
    .where(eq(s.products.id, productId));
  await auditStaff(db, {
    action: "product.photo_added",
    actorUserId,
    entityType: "product",
    entityId: productId,
    after: { mediaId: media.id },
  });
  return image!.id;
}

export async function updateProductImage(
  db: Database,
  imageId: string,
  input: { alt: Partial<Record<Locale, string>>; variantId: string | null },
  actorUserId: string,
): Promise<void> {
  const [image] = await db
    .select()
    .from(s.productImages)
    .where(eq(s.productImages.id, imageId));
  if (!image) throw new CatalogRefused("This photo no longer exists.");
  if (input.variantId) {
    const [variant] = await db
      .select({ id: s.productVariants.id })
      .from(s.productVariants)
      .where(
        and(
          eq(s.productVariants.id, input.variantId),
          eq(s.productVariants.productId, image.productId),
        ),
      );
    if (!variant) throw new CatalogRefused("Choose a variant of this piece.");
  }
  const alt = Object.fromEntries(
    Object.entries(input.alt)
      .map(([locale, text]) => [locale, (text ?? "").trim().slice(0, 200)])
      .filter(([, text]) => text),
  );
  await db
    .update(s.productImages)
    .set({ alt, variantId: input.variantId })
    .where(eq(s.productImages.id, imageId));
  await auditStaff(db, {
    action: "product.photo_changed",
    actorUserId,
    entityType: "product",
    entityId: image.productId,
    after: { imageId, alt, variantId: input.variantId },
  });
}

/** Moves a photo one place earlier or later; the first photo is the one the shop shows first. */
export async function moveProductImage(
  db: Database,
  imageId: string,
  direction: "up" | "down",
): Promise<void> {
  const [image] = await db
    .select()
    .from(s.productImages)
    .where(eq(s.productImages.id, imageId));
  if (!image) return;
  const all = await db
    .select({ id: s.productImages.id })
    .from(s.productImages)
    .where(eq(s.productImages.productId, image.productId))
    .orderBy(asc(s.productImages.sort), asc(s.productImages.createdAt));
  const index = all.findIndex((row) => row.id === imageId);
  const swap = direction === "up" ? index - 1 : index + 1;
  if (swap < 0 || swap >= all.length) return;
  [all[index], all[swap]] = [all[swap]!, all[index]!];
  await db.transaction(async (tx) => {
    for (const [sort, row] of all.entries())
      await tx
        .update(s.productImages)
        .set({ sort })
        .where(eq(s.productImages.id, row.id));
  });
}

export async function removeProductImage(
  db: Database,
  imageId: string,
  actorUserId: string,
): Promise<void> {
  const [target] = await db
    .select({
      productId: s.productImages.productId,
      status: s.products.status,
      photos: sql<number>`(SELECT count(*) FROM ${s.productImages} pi WHERE pi.product_id = ${s.products.id} AND pi.media_type = 'image')::int`,
    })
    .from(s.productImages)
    .innerJoin(s.products, eq(s.products.id, s.productImages.productId))
    .where(eq(s.productImages.id, imageId));
  if (!target) return;
  if (target.status === "active" && target.photos <= 1)
    throw new CatalogRefused(
      "A piece in the shop keeps at least one photo. Add the new photo first, then remove this one.",
    );
  const [image] = await db
    .delete(s.productImages)
    .where(eq(s.productImages.id, imageId))
    .returning();
  if (!image) return;
  // The stored file goes too when nothing else shows it.
  if (/^[0-9a-f-]{36}$/i.test(image.storageKey)) {
    const [used] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(s.productImages)
      .where(eq(s.productImages.storageKey, image.storageKey));
    if ((used?.n ?? 0) === 0)
      await db
        .delete(s.mediaFiles)
        .where(eq(s.mediaFiles.id, image.storageKey));
  }
  await auditStaff(db, {
    action: "product.photo_removed",
    actorUserId,
    entityType: "product",
    entityId: image.productId,
    before: { imageId, storageKey: image.storageKey },
  });
}
