import { and, asc, eq, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { locales, type Locale } from "@/i18n/config";
import { currencyCodes } from "@/lib/money/currencies";
import { CsvError, parseCsv, toCsv } from "./csv";
import { adjustStock } from "./inventory";
import { moneyInput, moneyMinor } from "./parse";
import {
  CatalogRefused,
  saveProductText,
  saveVariant,
  setProductCategories,
  slugify,
  type PriceInput,
} from "./products";

/*
 * Products in and out as a spreadsheet: one row per variant. Export writes every variant; import
 * updates the variants it finds (by variant code) and adds new variants and new products (as
 * drafts). An import is checked in full first and then written in one transaction: either every row
 * is saved or none is. Status is exported for reference but never imported; publishing stays a
 * deliberate step in the product page.
 */

export const MAX_IMPORT_ROWS = 2000;

const priceColumns = currencyCodes.flatMap((currency) => [
  `price_${currency}`,
  `sale_price_${currency}`,
]);

export function exportColumns(withCost: boolean): string[] {
  return [
    "product_sku",
    "variant_sku",
    "status",
    ...locales.map((locale) => `title_${locale}`),
    ...locales.map((locale) => `description_${locale}`),
    "category",
    "options",
    "barcode",
    ...priceColumns,
    ...(withCost ? ["cost_ILS"] : []),
    "stock",
    "weight_grams",
  ];
}

type Lookup = {
  attributes: Map<
    string,
    { id: string; isOption: boolean; values: Map<string, string> }
  >;
  valueCodes: Map<string, string>;
  categories: Map<string, string>;
};

async function lookup(db: Database): Promise<Lookup> {
  const [attributes, values, categories] = await Promise.all([
    db.select().from(s.attributes),
    db.select().from(s.attributeValues),
    db
      .select({ id: s.categories.id, code: s.categories.code })
      .from(s.categories),
  ]);
  const map: Lookup["attributes"] = new Map();
  const valueCodes = new Map<string, string>();
  for (const attribute of attributes) {
    const own = values.filter((value) => value.attributeId === attribute.id);
    map.set(attribute.code, {
      id: attribute.id,
      isOption: attribute.isVariantOption,
      values: new Map(own.map((value) => [value.code, value.id])),
    });
    for (const value of own)
      valueCodes.set(value.id, `${attribute.code}=${value.code}`);
  }
  return {
    attributes: map,
    valueCodes,
    categories: new Map(categories.map((row) => [row.code, row.id])),
  };
}

export async function exportCatalog(
  db: Database,
  withCost: boolean,
): Promise<string> {
  const codes = await lookup(db);
  const categoryCode = new Map(
    [...codes.categories].map(([code, id]) => [id, code]),
  );
  const [products, texts, primaries, variants, options, prices, stock] =
    await Promise.all([
      db.select().from(s.products).orderBy(asc(s.products.sku)),
      db.select().from(s.productTranslations),
      db
        .select()
        .from(s.productCategories)
        .where(eq(s.productCategories.isPrimary, true)),
      db
        .select()
        .from(s.productVariants)
        .orderBy(asc(s.productVariants.sort), asc(s.productVariants.sku)),
      db.select().from(s.variantAttributeValues),
      db.select().from(s.variantPrices),
      db.select().from(s.inventory).where(eq(s.inventory.locationCode, "main")),
    ]);
  const rows: string[][] = [exportColumns(withCost)];
  for (const product of products) {
    const text = (locale: Locale) =>
      texts.find(
        (row) => row.productId === product.id && row.locale === locale,
      );
    const primary = primaries.find((row) => row.productId === product.id);
    for (const variant of variants.filter(
      (row) => row.productId === product.id,
    )) {
      const price = (currency: string) =>
        prices.find(
          (row) =>
            row.variantId === variant.id && row.currencyCode === currency,
        );
      rows.push([
        product.sku,
        variant.sku,
        product.status,
        ...locales.map((locale) => text(locale)?.title ?? ""),
        ...locales.map((locale) => text(locale)?.description ?? ""),
        primary ? (categoryCode.get(primary.categoryId) ?? "") : "",
        options
          .filter((row) => row.variantId === variant.id)
          .map((row) => codes.valueCodes.get(row.attributeValueId) ?? "")
          .filter(Boolean)
          .sort()
          .join("; "),
        variant.barcode ?? "",
        ...currencyCodes.flatMap((currency) => [
          moneyInput(price(currency)?.priceMinor, currency),
          moneyInput(price(currency)?.salePriceMinor, currency),
        ]),
        ...(withCost ? [moneyInput(variant.costMinor, "ILS")] : []),
        String(stock.find((row) => row.variantId === variant.id)?.onHand ?? 0),
        variant.weightGrams?.toString() ?? "",
      ]);
    }
  }
  return toCsv(rows);
}

export type ImportSummary = {
  rows: number;
  newProducts: number;
  newVariants: number;
  updatedVariants: number;
  stockChanges: number;
  errors: string[];
  notes: string[];
};

type Row = Record<string, string>;

/**
 * Checks a file and, unless `dryRun`, saves it. Errors name the row (as numbered in a spreadsheet,
 * the header being row 1) and the problem; with any error nothing is saved.
 */
export async function importCatalog(
  db: Database,
  csvText: string,
  options: {
    dryRun: boolean;
    mayCost: boolean;
    mayStock: boolean;
    actorUserId: string;
  },
): Promise<ImportSummary> {
  const summary: ImportSummary = {
    rows: 0,
    newProducts: 0,
    newVariants: 0,
    updatedVariants: 0,
    stockChanges: 0,
    errors: [],
    notes: [],
  };
  let table: string[][];
  try {
    table = parseCsv(csvText);
  } catch (error) {
    summary.errors.push(
      error instanceof CsvError ? error.message : "The file could not be read.",
    );
    return summary;
  }
  const [header, ...body] = table;
  if (!header) {
    summary.errors.push("The file is empty.");
    return summary;
  }
  const columns = header.map((name) => name.trim());
  const known = new Set([...exportColumns(true)]);
  for (const name of columns)
    if (!known.has(name))
      summary.errors.push(
        `Unknown column "${name}". Use the columns of an exported file.`,
      );
  for (const required of ["product_sku", "variant_sku", "price_ILS"])
    if (!columns.includes(required))
      summary.errors.push(`The column "${required}" is missing.`);
  if (body.length > MAX_IMPORT_ROWS)
    summary.errors.push(
      `The file has ${body.length} rows; import at most ${MAX_IMPORT_ROWS} at a time.`,
    );
  if (summary.errors.length) return summary;
  if (columns.includes("cost_ILS") && !options.mayCost)
    summary.notes.push(
      "The cost column was left out: your role does not include costs.",
    );
  if (columns.includes("stock") && !options.mayStock)
    summary.notes.push(
      "The stock column was left out: your role does not include changing stock.",
    );
  if (columns.includes("status"))
    summary.notes.push(
      "The status column is not imported. New pieces arrive as drafts; publish them from their page.",
    );

  const rows: Row[] = body.map((cells) =>
    Object.fromEntries(
      columns.map((name, index) => [name, (cells[index] ?? "").trim()]),
    ),
  );
  summary.rows = rows.length;
  const codes = await lookup(db);

  const run = async (tx: Database) => {
    const seenVariants = new Set<string>();
    for (const [index, row] of rows.entries()) {
      const line = index + 2;
      try {
        await importRow(
          tx,
          row,
          columns,
          codes,
          options,
          summary,
          seenVariants,
        );
      } catch (error) {
        if (error instanceof Error && /Refused$/.test(error.name))
          summary.errors.push(`Row ${line}: ${error.message}`);
        else throw error;
        if (summary.errors.length >= 50) {
          summary.errors.push("Stopped after 50 problems.");
          break;
        }
      }
    }
    if (summary.errors.length || options.dryRun) throw new RollBack();
  };
  try {
    await db.transaction(async (tx) => run(tx as unknown as Database));
  } catch (error) {
    if (!(error instanceof RollBack)) throw error;
  }
  return summary;
}

class RollBack extends Error {}

async function importRow(
  db: Database,
  row: Row,
  columns: string[],
  codes: Lookup,
  options: { mayCost: boolean; mayStock: boolean; actorUserId: string },
  summary: ImportSummary,
  seenVariants: Set<string>,
) {
  const has = (name: string) => columns.includes(name);
  const productSku = row.product_sku!.toUpperCase();
  const variantSku = row.variant_sku!.toUpperCase();
  if (!productSku || !variantSku)
    throw new CatalogRefused("product_sku and variant_sku are required.");
  if (seenVariants.has(variantSku))
    throw new CatalogRefused(
      `The variant ${variantSku} appears twice in the file.`,
    );
  seenVariants.add(variantSku);

  let [product] = await db
    .select({ id: s.products.id })
    .from(s.products)
    .where(sql`lower(${s.products.sku}) = lower(${productSku})`);
  const [variant] = await db
    .select()
    .from(s.productVariants)
    .where(sql`lower(${s.productVariants.sku}) = lower(${variantSku})`);
  if (variant && product && variant.productId !== product.id)
    throw new CatalogRefused(
      `The variant ${variantSku} belongs to another piece, not ${productSku}.`,
    );
  if (variant && !product)
    throw new CatalogRefused(
      `The variant ${variantSku} belongs to another piece, not ${productSku}.`,
    );

  const categoryId =
    has("category") && row.category
      ? codes.categories.get(row.category)
      : undefined;
  if (has("category") && row.category && !categoryId)
    throw new CatalogRefused(
      `There is no category with the code "${row.category}".`,
    );

  if (!product) {
    const title = row.title_en ?? "";
    if (!title)
      throw new CatalogRefused(
        `${productSku} is new: give its English name (title_en).`,
      );
    const base = slugify(title) || "piece";
    let slug = base;
    for (let n = 2; ; n++) {
      const [taken] = await db
        .select({ id: s.productTranslations.productId })
        .from(s.productTranslations)
        .where(
          and(
            eq(s.productTranslations.locale, "en"),
            eq(s.productTranslations.slug, slug),
          ),
        );
      if (!taken) break;
      slug = `${base}-${n}`;
    }
    [product] = await db
      .insert(s.products)
      .values({ sku: productSku })
      .returning({ id: s.products.id });
    await db.insert(s.productTranslations).values({
      productId: product!.id,
      locale: "en",
      title: title.slice(0, 140),
      slug,
      description: (row.description_en ?? "").slice(0, 5000),
    });
    summary.newProducts++;
  }
  const productId = product!.id;

  // Words: only cells with something in them change anything.
  for (const locale of locales) {
    const title = row[`title_${locale}`];
    const description = row[`description_${locale}`];
    if (!title && !description) continue;
    const [current] = await db
      .select()
      .from(s.productTranslations)
      .where(
        and(
          eq(s.productTranslations.productId, productId),
          eq(s.productTranslations.locale, locale),
        ),
      );
    const nextTitle = title || current?.title || "";
    if (!nextTitle) continue;
    if (
      current &&
      current.title === nextTitle &&
      (!description || current.description === description)
    )
      continue;
    await saveProductText(
      db,
      productId,
      locale,
      {
        title: nextTitle,
        slug: current?.slug ?? "",
        subtitle: current?.subtitle ?? "",
        description: description || current?.description || "",
        materialsText: current?.materialsText ?? "",
        careText: current?.careText ?? "",
        seoTitle: current?.seoTitle ?? "",
        seoDescription: current?.seoDescription ?? "",
      },
      options.actorUserId,
    );
  }

  if (categoryId) {
    const current = await db
      .select()
      .from(s.productCategories)
      .where(eq(s.productCategories.productId, productId));
    const primary = current.find((row) => row.isPrimary)?.categoryId;
    if (primary !== categoryId)
      await setProductCategories(
        db,
        productId,
        [categoryId, ...current.map((row) => row.categoryId)],
        categoryId,
        options.actorUserId,
      );
  }

  // Options, as "metal=gold_vermeil; ring_size=eu_52".
  const currentOptionIds = variant
    ? (
        await db
          .select({ id: s.variantAttributeValues.attributeValueId })
          .from(s.variantAttributeValues)
          .where(eq(s.variantAttributeValues.variantId, variant.id))
      ).map((row) => row.id)
    : [];
  let optionValueIds: string[] | undefined;
  if (has("options")) {
    optionValueIds = [];
    for (const pair of (row.options ?? "")
      .split(/[;\n]/)
      .map((part) => part.trim())
      .filter(Boolean)) {
      const [attributeCode, valueCode] = pair
        .split("=")
        .map((part) => part?.trim() ?? "");
      const attribute = codes.attributes.get(attributeCode ?? "");
      const valueId = attribute?.values.get(valueCode ?? "");
      if (!attribute || !attribute.isOption || !valueId)
        throw new CatalogRefused(
          `The option "${pair}" is not known. Write options as code=value, for example metal=silver_925.`,
        );
      optionValueIds.push(valueId);
    }
  } else if (variant) {
    optionValueIds = currentOptionIds;
  }

  const currentPrices = variant
    ? await db
        .select()
        .from(s.variantPrices)
        .where(eq(s.variantPrices.variantId, variant.id))
    : [];
  const prices: PriceInput[] = [];
  for (const currency of currencyCodes) {
    const current = currentPrices.find((row) => row.currencyCode === currency);
    if (!has(`price_${currency}`)) {
      if (current)
        prices.push({
          currency,
          priceMinor: current.priceMinor,
          salePriceMinor: current.salePriceMinor,
          saleStartsAt: current.saleStartsAt,
          saleEndsAt: current.saleEndsAt,
        });
      continue;
    }
    const price = moneyMinor(
      row[`price_${currency}`] ?? "",
      currency,
      `price_${currency}`,
    );
    const sale = has(`sale_price_${currency}`)
      ? moneyMinor(
          row[`sale_price_${currency}`] ?? "",
          currency,
          `sale_price_${currency}`,
        )
      : (current?.salePriceMinor ?? null);
    if (price === null) {
      if (currency === "ILS")
        throw new CatalogRefused("price_ILS is required.");
      if (sale !== null)
        throw new CatalogRefused(
          `sale_price_${currency} needs price_${currency}.`,
        );
      continue;
    }
    const keepWindow = current && current.salePriceMinor === sale;
    prices.push({
      currency,
      priceMinor: price,
      salePriceMinor: sale,
      saleStartsAt: keepWindow ? current.saleStartsAt : null,
      saleEndsAt: keepWindow ? current.saleEndsAt : null,
    });
  }

  const weight =
    has("weight_grams") && row.weight_grams
      ? Number(row.weight_grams)
      : (variant?.weightGrams ?? null);
  if (weight !== null && (!Number.isInteger(weight) || weight <= 0))
    throw new CatalogRefused("weight_grams is a whole number above 0.");
  const barcode = has("barcode")
    ? row.barcode || null
    : (variant?.barcode ?? null);
  const costMinor =
    options.mayCost && has("cost_ILS")
      ? moneyMinor(row.cost_ILS ?? "", "ILS", "cost_ILS")
      : undefined;
  const sameList = (a: string[], b: string[]) =>
    a.length === b.length && [...a].sort().join() === [...b].sort().join();
  // A row that changes nothing is left alone: no new version, no activity-log entry.
  const unchanged =
    variant !== undefined &&
    variant.sku === variantSku &&
    (variant.barcode ?? null) === barcode &&
    (costMinor === undefined || costMinor === variant.costMinor) &&
    (variant.weightGrams ?? null) === weight &&
    sameList(optionValueIds ?? [], currentOptionIds) &&
    prices.length === currentPrices.length &&
    prices.every((price) => {
      const current = currentPrices.find(
        (row) => row.currencyCode === price.currency,
      );
      return (
        current !== undefined &&
        current.priceMinor === price.priceMinor &&
        current.salePriceMinor === price.salePriceMinor
      );
    });
  const savedId = unchanged
    ? variant.id
    : await saveVariant(
        db,
        productId,
        variant?.id ?? null,
        {
          sku: variantSku,
          barcode,
          costMinor,
          weightGrams: weight,
          isActive: variant?.isActive ?? true,
          isDefault: variant?.isDefault ?? false,
          optionValueIds: optionValueIds ?? [],
          prices,
        },
        options.actorUserId,
      );
  if (!variant) summary.newVariants++;
  else if (!unchanged) summary.updatedVariants++;

  if (options.mayStock && has("stock") && row.stock !== "") {
    if (!/^\d{1,6}$/.test(row.stock ?? ""))
      throw new CatalogRefused("stock is a whole number, 0 or more.");
    const wanted = Number(row.stock);
    const [current] = await db
      .select({ onHand: s.inventory.onHand })
      .from(s.inventory)
      .where(
        and(
          eq(s.inventory.variantId, savedId),
          eq(s.inventory.locationCode, "main"),
        ),
      );
    if ((current?.onHand ?? 0) !== wanted) {
      await adjustStock(
        db,
        {
          variantId: savedId,
          mode: "set",
          quantity: wanted,
          reason: "adjustment",
          note: "Set by product import",
        },
        options.actorUserId,
      );
      summary.stockChanges++;
    }
  }
}
