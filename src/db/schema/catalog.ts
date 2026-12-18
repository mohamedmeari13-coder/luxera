import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import {
  at,
  bytea,
  createdAt,
  id,
  inList,
  labels,
  localeCheck,
  updatedAt,
  type LocalizedText,
} from "./_shared";
import { countries, currencies } from "./geo";
import { users } from "./identity";

const slugCheck = sql`slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`;

export const categories = pgTable(
  "categories",
  {
    id: id(),
    parentId: uuid("parent_id").references((): AnyPgColumn => categories.id, {
      onDelete: "set null",
    }),
    code: text("code").notNull(),
    sort: integer("sort").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    imageKey: text("image_key"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("categories_code_key").on(t.code),
    index("categories_parent_idx").on(t.parentId, t.sort),
    check(
      "categories_not_own_parent",
      sql`parent_id IS NULL OR parent_id <> id`,
    ),
  ],
);

export const categoryTranslations = pgTable(
  "category_translations",
  {
    categoryId: uuid("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "cascade" }),
    locale: text("locale").notNull(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    description: text("description"),
    seoTitle: text("seo_title"),
    seoDescription: text("seo_description"),
  },
  (t) => [
    primaryKey({ columns: [t.categoryId, t.locale] }),
    uniqueIndex("category_translations_locale_slug_key").on(t.locale, t.slug),
    check("category_translations_locale_check", localeCheck()),
    check("category_translations_slug_format", slugCheck),
  ],
);

export const productStatuses = ["draft", "active", "archived"] as const;
export const taxClasses = ["standard", "reduced", "zero"] as const;

/** A style (one product page). What is sold and stocked is a variant of it. */
export const products = pgTable(
  "products",
  {
    id: id(),
    /** Style code, e.g. "LX-NK-0042". Each variant has its own SKU as well. */
    sku: text("sku").notNull(),
    barcode: text("barcode"),
    status: text("status", { enum: productStatuses })
      .notNull()
      .default("draft"),
    isFeatured: boolean("is_featured").notNull().default(false),
    isGiftable: boolean("is_giftable").notNull().default(true),
    /** Customs: where it was made, and its HS tariff code (6 to 10 digits). */
    countryOfOrigin: char("country_of_origin", { length: 2 }).references(
      () => countries.code,
    ),
    hsCode: text("hs_code"),
    taxClass: text("tax_class", { enum: taxClasses })
      .notNull()
      .default("standard"),
    weightGrams: integer("weight_grams"),
    lengthMm: integer("length_mm"),
    widthMm: integer("width_mm"),
    heightMm: integer("height_mm"),
    lowStockThreshold: integer("low_stock_threshold").notNull().default(3),
    publishedAt: at("published_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("products_sku_key").on(t.sku),
    uniqueIndex("products_barcode_key").on(t.barcode),
    index("products_status_published_idx").on(t.status, t.publishedAt),
    check("products_status_check", inList("status", productStatuses)),
    check("products_tax_class_check", inList("tax_class", taxClasses)),
    check(
      "products_hs_code_format",
      sql`hs_code IS NULL OR hs_code ~ '^[0-9]{6,10}$'`,
    ),
    check(
      "products_dimensions_positive",
      sql`coalesce(weight_grams, 1) > 0 AND coalesce(length_mm, 1) > 0 AND coalesce(width_mm, 1) > 0 AND coalesce(height_mm, 1) > 0`,
    ),
    check("products_low_stock_nonnegative", sql`low_stock_threshold >= 0`),
  ],
);

export const productTranslations = pgTable(
  "product_translations",
  {
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    locale: text("locale").notNull(),
    title: text("title").notNull(),
    slug: text("slug").notNull(),
    subtitle: text("subtitle"),
    description: text("description").notNull().default(""),
    materialsText: text("materials_text"),
    careText: text("care_text"),
    seoTitle: text("seo_title"),
    seoDescription: text("seo_description"),
  },
  (t) => [
    primaryKey({ columns: [t.productId, t.locale] }),
    uniqueIndex("product_translations_locale_slug_key").on(t.locale, t.slug),
    check("product_translations_locale_check", localeCheck()),
    check("product_translations_slug_format", slugCheck),
  ],
);

export const productCategories = pgTable(
  "product_categories",
  {
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "cascade" }),
    isPrimary: boolean("is_primary").notNull().default(false),
    sort: integer("sort").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.productId, t.categoryId] }),
    index("product_categories_category_idx").on(t.categoryId, t.sort),
    uniqueIndex("product_categories_one_primary")
      .on(t.productId)
      .where(sql`is_primary`),
  ],
);

export const attributeKinds = [
  "color",
  "size",
  "material",
  "metal",
  "stone",
  "length",
  "style",
] as const;

/** Filterable facts and variant options: metal, colour, ring size, stone, chain length. */
export const attributes = pgTable(
  "attributes",
  {
    id: id(),
    code: text("code").notNull(),
    kind: text("kind", { enum: attributeKinds }).notNull(),
    name: labels("name"),
    isFilterable: boolean("is_filterable").notNull().default(true),
    isVariantOption: boolean("is_variant_option").notNull().default(false),
    sort: integer("sort").notNull().default(0),
  },
  (t) => [
    uniqueIndex("attributes_code_key").on(t.code),
    check("attributes_kind_check", inList("kind", attributeKinds)),
  ],
);

export const attributeValues = pgTable(
  "attribute_values",
  {
    id: id(),
    attributeId: uuid("attribute_id")
      .notNull()
      .references(() => attributes.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    name: labels("name"),
    /** Colour swatch for colour and metal values, "#RRGGBB". */
    swatchHex: text("swatch_hex"),
    /** Purity or hallmark shown on the product, e.g. "925", "18K". */
    hallmark: text("hallmark"),
    sort: integer("sort").notNull().default(0),
  },
  (t) => [
    uniqueIndex("attribute_values_attribute_code_key").on(
      t.attributeId,
      t.code,
    ),
    check(
      "attribute_values_swatch_format",
      sql`swatch_hex IS NULL OR swatch_hex ~ '^#[0-9A-Fa-f]{6}$'`,
    ),
  ],
);

export const productAttributeValues = pgTable(
  "product_attribute_values",
  {
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    attributeValueId: uuid("attribute_value_id")
      .notNull()
      .references(() => attributeValues.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.productId, t.attributeValueId] }),
    index("product_attribute_values_value_idx").on(t.attributeValueId),
  ],
);

export const productVariants = pgTable(
  "product_variants",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    sku: text("sku").notNull(),
    barcode: text("barcode"),
    /** What one piece cost the store, in the base currency. Staff only; used for margin reports. */
    costMinor: integer("cost_minor"),
    weightGrams: integer("weight_grams"),
    isDefault: boolean("is_default").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    sort: integer("sort").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("product_variants_sku_key").on(t.sku),
    uniqueIndex("product_variants_barcode_key").on(t.barcode),
    index("product_variants_product_idx").on(t.productId, t.sort),
    uniqueIndex("product_variants_one_default")
      .on(t.productId)
      .where(sql`is_default`),
    check(
      "product_variants_cost_nonnegative",
      sql`cost_minor IS NULL OR cost_minor >= 0`,
    ),
  ],
);

export const variantAttributeValues = pgTable(
  "variant_attribute_values",
  {
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "cascade" }),
    attributeValueId: uuid("attribute_value_id")
      .notNull()
      .references(() => attributeValues.id, { onDelete: "restrict" }),
  },
  (t) => [primaryKey({ columns: [t.variantId, t.attributeValueId] })],
);

/**
 * Shelf prices per currency. The base currency row is required for a sellable variant; another
 * currency without a row is converted from the base price with the latest exchange rate.
 */
export const variantPrices = pgTable(
  "variant_prices",
  {
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "cascade" }),
    currencyCode: char("currency_code", { length: 3 })
      .notNull()
      .references(() => currencies.code),
    priceMinor: integer("price_minor").notNull(),
    salePriceMinor: integer("sale_price_minor"),
    saleStartsAt: at("sale_starts_at"),
    saleEndsAt: at("sale_ends_at"),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.variantId, t.currencyCode] }),
    check("variant_prices_positive", sql`price_minor > 0`),
    check(
      "variant_prices_sale_below_price",
      sql`sale_price_minor IS NULL OR (sale_price_minor > 0 AND sale_price_minor < price_minor)`,
    ),
    check(
      "variant_prices_sale_window",
      sql`sale_starts_at IS NULL OR sale_ends_at IS NULL OR sale_starts_at < sale_ends_at`,
    ),
  ],
);

export const mediaContentTypes = ["image/webp"] as const;

/**
 * Photos uploaded in the admin panel, kept in the database and served at /media/{id}. Each upload is
 * re-encoded on arrival (WebP, at most 2400 pixels on its long side, no camera or location data), so
 * what is stored is always a clean image. A file is never changed: a new photo gets a new id.
 */
export const mediaFiles = pgTable(
  "media_files",
  {
    id: id(),
    contentType: text("content_type").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    byteSize: integer("byte_size").notNull(),
    sha256: text("sha256").notNull(),
    data: bytea("data").notNull(),
    originalName: text("original_name"),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
  },
  (t) => [
    index("media_files_sha256_idx").on(t.sha256),
    check(
      "media_files_content_type_check",
      inList("content_type", mediaContentTypes),
    ),
    check(
      "media_files_size_positive",
      sql`width > 0 AND height > 0 AND byte_size > 0`,
    ),
  ],
);

export const mediaTypes = ["image", "video"] as const;

/** Photos and videos of a product, optionally tied to one variant (the rose-gold photo for rose gold). */
export const productImages = pgTable(
  "product_images",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id").references(() => productVariants.id, {
      onDelete: "set null",
    }),
    mediaType: text("media_type", { enum: mediaTypes })
      .notNull()
      .default("image"),
    storageKey: text("storage_key").notNull(),
    posterKey: text("poster_key"),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    alt: jsonb("alt").$type<Partial<LocalizedText>>().notNull().default({}),
    sort: integer("sort").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    index("product_images_product_idx").on(t.productId, t.sort),
    check("product_images_media_type_check", inList("media_type", mediaTypes)),
    check("product_images_size_positive", sql`width > 0 AND height > 0`),
  ],
);

export const tags = pgTable("tags", {
  id: id(),
  code: text("code").notNull().unique(),
  name: labels("name"),
});

export const productTags = pgTable(
  "product_tags",
  {
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    tagId: uuid("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.productId, t.tagId] }),
    index("product_tags_tag_idx").on(t.tagId),
  ],
);

export const collectionKinds = ["manual", "rules"] as const;

/** Featured collections and gift edits, hand-picked or by rules (tag, category, price band). */
export const collections = pgTable(
  "collections",
  {
    id: id(),
    code: text("code").notNull(),
    kind: text("kind", { enum: collectionKinds }).notNull().default("manual"),
    rules: jsonb("rules").$type<Record<string, unknown>>(),
    isActive: boolean("is_active").notNull().default(false),
    isFeatured: boolean("is_featured").notNull().default(false),
    heroImageKey: text("hero_image_key"),
    startsAt: at("starts_at"),
    endsAt: at("ends_at"),
    sort: integer("sort").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("collections_code_key").on(t.code),
    check("collections_kind_check", inList("kind", collectionKinds)),
  ],
);

export const collectionTranslations = pgTable(
  "collection_translations",
  {
    collectionId: uuid("collection_id")
      .notNull()
      .references(() => collections.id, { onDelete: "cascade" }),
    locale: text("locale").notNull(),
    title: text("title").notNull(),
    slug: text("slug").notNull(),
    description: text("description"),
    seoTitle: text("seo_title"),
    seoDescription: text("seo_description"),
  },
  (t) => [
    primaryKey({ columns: [t.collectionId, t.locale] }),
    uniqueIndex("collection_translations_locale_slug_key").on(t.locale, t.slug),
    check("collection_translations_locale_check", localeCheck()),
    check("collection_translations_slug_format", slugCheck),
  ],
);

export const collectionProducts = pgTable(
  "collection_products",
  {
    collectionId: uuid("collection_id")
      .notNull()
      .references(() => collections.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    sort: integer("sort").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.collectionId, t.productId] }),
    index("collection_products_product_idx").on(t.productId),
  ],
);

export const relationKinds = [
  "cross_sell",
  "upsell",
  "frequently_bought",
  "complete_the_look",
] as const;

export const productRelations = pgTable(
  "product_relations",
  {
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    relatedProductId: uuid("related_product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: relationKinds }).notNull(),
    sort: smallint("sort").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.productId, t.relatedProductId, t.kind] }),
    check("product_relations_not_self", sql`product_id <> related_product_id`),
    check("product_relations_kind_check", inList("kind", relationKinds)),
  ],
);

/** Stock per variant and location. "reserved" is held by unpaid orders until they pay or expire. */
export const inventory = pgTable(
  "inventory",
  {
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "cascade" }),
    locationCode: text("location_code").notNull().default("main"),
    onHand: integer("on_hand").notNull().default(0),
    reserved: integer("reserved").notNull().default(0),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.variantId, t.locationCode] }),
    check("inventory_on_hand_nonnegative", sql`on_hand >= 0`),
    check(
      "inventory_reserved_within_stock",
      sql`reserved >= 0 AND reserved <= on_hand`,
    ),
  ],
);

export const movementReasons = [
  "receive",
  "sale",
  "reserve",
  "release",
  "return",
  "adjustment",
  "damage",
  "transfer",
] as const;

/** Every change to stock, with who and why. The inventory row is the running total of these. */
export const inventoryMovements = pgTable(
  "inventory_movements",
  {
    id: id(),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "cascade" }),
    locationCode: text("location_code").notNull().default("main"),
    onHandDelta: integer("on_hand_delta").notNull().default(0),
    reservedDelta: integer("reserved_delta").notNull().default(0),
    reason: text("reason", { enum: movementReasons }).notNull(),
    referenceType: text("reference_type"),
    referenceId: text("reference_id"),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [
    index("inventory_movements_variant_idx").on(t.variantId, t.createdAt),
    index("inventory_movements_reference_idx").on(
      t.referenceType,
      t.referenceId,
    ),
    check(
      "inventory_movements_reason_check",
      inList("reason", movementReasons),
    ),
    check(
      "inventory_movements_changes_something",
      sql`on_hand_delta <> 0 OR reserved_delta <> 0`,
    ),
  ],
);
