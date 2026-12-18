import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  at,
  createdAt,
  id,
  inList,
  labels,
  localeCheck,
  updatedAt,
  type LocalizedText,
} from "./_shared";
import { products, productVariants } from "./catalog";
import { currencies, markets } from "./geo";
import { users } from "./identity";

/** A snapshot of an address as it was at checkout; later edits to the address book do not change it. */
export type AddressSnapshot = {
  fullName: string;
  company?: string;
  line1: string;
  line2?: string;
  city: string;
  region?: string;
  postalCode?: string;
  countryCode: string;
  phone?: string;
};

export const phoneChannels = ["sms", "whatsapp"] as const;

export const cartStatuses = [
  "active",
  "converted",
  "abandoned",
  "merged",
] as const;

/** A bag. A guest's is found by a hashed token from an HttpOnly cookie; a customer's by user. */
export const carts = pgTable(
  "carts",
  {
    id: id(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash"),
    status: text("status", { enum: cartStatuses }).notNull().default("active"),
    currencyCode: char("currency_code", { length: 3 })
      .notNull()
      .references(() => currencies.code),
    marketCode: text("market_code")
      .notNull()
      .references(() => markets.code),
    locale: text("locale").notNull(),
    couponCode: text("coupon_code"),
    /** Loyalty points the signed-in shopper chose to spend on this bag. */
    pointsToUse: integer("points_to_use").notNull().default(0),
    /** Only kept when the shopper agreed to a reminder about an unfinished order. */
    recoveryEmail: text("recovery_email"),
    recoveryEmailSentAt: at("recovery_email_sent_at"),
    /** Checkout so far: where the order confirmation goes, the delivery address and method. */
    checkoutEmail: text("checkout_email"),
    shippingAddress: jsonb("shipping_address").$type<AddressSnapshot>(),
    /** Checked against shipping_methods on every read (no foreign key: shipping depends on this file). */
    shippingMethodId: uuid("shipping_method_id"),
    /** Order updates to the delivery phone too, when the shopper asked: sms or whatsapp. */
    updatesChannel: text("updates_channel", { enum: phoneChannels }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    expiresAt: at("expires_at"),
  },
  (t) => [
    check(
      "carts_has_owner",
      sql`user_id IS NOT NULL OR token_hash IS NOT NULL`,
    ),
    check("carts_status_check", inList("status", cartStatuses)),
    check("carts_points_nonnegative", sql`points_to_use >= 0`),
    check(
      "carts_updates_channel_check",
      sql`updates_channel IS NULL OR ${inList("updates_channel", phoneChannels)}`,
    ),
    check("carts_locale_check", localeCheck()),
    uniqueIndex("carts_token_hash_key").on(t.tokenHash),
    uniqueIndex("carts_one_active_per_user")
      .on(t.userId)
      .where(sql`status = 'active' AND user_id IS NOT NULL`),
    index("carts_status_updated_idx").on(t.status, t.updatedAt),
  ],
);

export const cartItems = pgTable(
  "cart_items",
  {
    id: id(),
    cartId: uuid("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "cascade" }),
    quantity: integer("quantity").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("cart_items_cart_variant_key").on(t.cartId, t.variantId),
    check("cart_items_quantity_range", sql`quantity BETWEEN 1 AND 20`),
  ],
);

export const wishlists = pgTable(
  "wishlists",
  {
    id: id(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      "wishlists_has_owner",
      sql`user_id IS NOT NULL OR token_hash IS NOT NULL`,
    ),
    uniqueIndex("wishlists_user_key").on(t.userId),
    uniqueIndex("wishlists_token_hash_key").on(t.tokenHash),
  ],
);

export const wishlistItems = pgTable(
  "wishlist_items",
  {
    wishlistId: uuid("wishlist_id")
      .notNull()
      .references(() => wishlists.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id").references(() => productVariants.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.wishlistId, t.productId] })],
);

export const orderStatuses = [
  "pending_payment",
  "paid",
  "processing",
  "ready_to_ship",
  "shipped",
  "delivered",
  "completed",
  "cancelled",
  "payment_failed",
  "expired",
] as const;
export const paymentStatuses = [
  "unpaid",
  "pending",
  "authorized",
  "paid",
  "partially_refunded",
  "refunded",
  "failed",
] as const;
export const fulfillmentStatuses = [
  "unfulfilled",
  "partially_fulfilled",
  "fulfilled",
  "partially_returned",
  "returned",
] as const;
export const incoterms = ["DAP", "DDP"] as const;

export type ShippingMethodSnapshot = {
  methodId: string;
  carrierCode: string | null;
  service: string | null;
  kind: "standard" | "express" | "pickup";
  label: string;
  /** "carrier" when the price came from the carrier's rate API, "manual" when the store set it. */
  rateSource: "carrier" | "manual";
  /** For a carrier price: the quote it came from and the carrier's own delivery estimate. */
  quoteId?: string;
  serviceName?: string | null;
  estimateFrom?: string | null;
  estimateTo?: string | null;
  /** For a store rate: the delivery days the owner set. */
  minDays?: number | null;
  maxDays?: number | null;
};

export const orders = pgTable(
  "orders",
  {
    id: id(),
    /** What the customer sees, e.g. "LX-7Q4K2M". Random, so it reveals nothing about sales volume. */
    number: text("number").notNull(),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    email: text("email").notNull(),
    phone: text("phone"),
    locale: text("locale").notNull(),
    marketCode: text("market_code")
      .notNull()
      .references(() => markets.code),
    currencyCode: char("currency_code", { length: 3 })
      .notNull()
      .references(() => currencies.code),
    status: text("status", { enum: orderStatuses })
      .notNull()
      .default("pending_payment"),
    paymentStatus: text("payment_status", { enum: paymentStatuses })
      .notNull()
      .default("unpaid"),
    fulfillmentStatus: text("fulfillment_status", { enum: fulfillmentStatuses })
      .notNull()
      .default("unfulfilled"),
    subtotalMinor: integer("subtotal_minor").notNull(),
    /** Off the pieces: the coupon's part plus the points' part (both also spread over the items). */
    discountMinor: integer("discount_minor").notNull().default(0),
    shippingMinor: integer("shipping_minor").notNull().default(0),
    /** Delivery the coupon made free: the price it would have cost (shipping_minor is then 0). */
    shippingDiscountMinor: integer("shipping_discount_minor")
      .notNull()
      .default(0),
    /** Loyalty points spent, and what they took off. */
    pointsUsed: integer("points_used").notNull().default(0),
    pointsValueMinor: integer("points_value_minor").notNull().default(0),
    taxMinor: integer("tax_minor").notNull().default(0),
    dutyMinor: integer("duty_minor").notNull().default(0),
    totalMinor: integer("total_minor").notNull(),
    pricesIncludeTax: boolean("prices_include_tax").notNull(),
    /** Tax per rule, as worked out at checkout (phase G); names kept so the order reads the same later. */
    taxBreakdown: jsonb("tax_breakdown").$type<
      Array<{
        ruleId: string;
        rateBps: number;
        amountMinor: number;
        scheme?: string;
        name?: LocalizedText;
        countryCode?: string | null;
      }>
    >(),
    /** The order total in the base currency, and the rate used, for reports across currencies. */
    baseCurrencyCode: char("base_currency_code", { length: 3 })
      .notNull()
      .references(() => currencies.code),
    /** Empty when the owner has set no exchange rate for the order's currency. */
    baseTotalMinor: integer("base_total_minor"),
    exchangeRate: numeric("exchange_rate", { precision: 20, scale: 10 }),
    shippingAddress: jsonb("shipping_address").$type<AddressSnapshot>(),
    billingAddress: jsonb("billing_address").$type<AddressSnapshot>(),
    shippingMethod: jsonb("shipping_method").$type<ShippingMethodSnapshot>(),
    incoterm: text("incoterm", { enum: incoterms }),
    couponCode: text("coupon_code"),
    /** Order updates to the delivery phone as well as by email, when the customer asked: sms or whatsapp. */
    updatesChannel: text("updates_channel", { enum: phoneChannels }),
    customerNote: text("customer_note"),
    isGift: boolean("is_gift").notNull().default(false),
    giftMessage: text("gift_message"),
    placedAt: at("placed_at").notNull().defaultNow(),
    paymentExpiresAt: at("payment_expires_at"),
    /** The bag the order came from: emptied once the payment is confirmed. */
    cartId: uuid("cart_id").references(() => carts.id, {
      onDelete: "set null",
    }),
    /** SHA-256 of the secret in the order's link, so a guest can open their order without an account. */
    accessTokenHash: text("access_token_hash"),
    paidAt: at("paid_at"),
    shippedAt: at("shipped_at"),
    deliveredAt: at("delivered_at"),
    cancelledAt: at("cancelled_at"),
    cancelReason: text("cancel_reason"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("orders_number_key").on(t.number),
    index("orders_user_idx").on(t.userId, t.placedAt),
    index("orders_status_idx").on(t.status, t.placedAt),
    index("orders_placed_idx").on(t.placedAt),
    index("orders_email_idx").on(t.email),
    index("orders_cart_idx").on(t.cartId),
    index("orders_payment_expiry_idx")
      .on(t.paymentExpiresAt)
      .where(sql`status = 'pending_payment'`),
    check("orders_status_check", inList("status", orderStatuses)),
    check(
      "orders_payment_status_check",
      inList("payment_status", paymentStatuses),
    ),
    check(
      "orders_fulfillment_status_check",
      inList("fulfillment_status", fulfillmentStatuses),
    ),
    check(
      "orders_incoterm_check",
      sql`incoterm IS NULL OR incoterm IN ('DAP', 'DDP')`,
    ),
    check("orders_locale_check", localeCheck()),
    check(
      "orders_updates_channel_check",
      sql`updates_channel IS NULL OR ${inList("updates_channel", phoneChannels)}`,
    ),
    check(
      "orders_amounts_nonnegative",
      sql`subtotal_minor >= 0 AND discount_minor >= 0 AND shipping_minor >= 0 AND tax_minor >= 0 AND duty_minor >= 0 AND total_minor >= 0 AND base_total_minor >= 0`,
    ),
    check(
      "orders_rewards_nonnegative",
      sql`shipping_discount_minor >= 0 AND points_used >= 0 AND points_value_minor >= 0 AND points_value_minor <= discount_minor AND discount_minor <= subtotal_minor`,
    ),
    check("orders_exchange_rate_positive", sql`exchange_rate > 0`),
  ],
);

/**
 * Extra links to an order, one per email that carries one (shipped, delivered), so a newer email
 * never disables the link in an older one. Only the SHA-256 of each link's secret is kept.
 */
export const orderAccessLinks = pgTable(
  "order_access_links",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    purpose: text("purpose").notNull(),
    expiresAt: at("expires_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("order_access_links_order_idx").on(t.orderId),
    uniqueIndex("order_access_links_token_key").on(t.tokenHash),
  ],
);

export const orderItems = pgTable(
  "order_items",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    productId: uuid("product_id").references(() => products.id, {
      onDelete: "set null",
    }),
    variantId: uuid("variant_id").references(() => productVariants.id, {
      onDelete: "set null",
    }),
    sku: text("sku").notNull(),
    title: text("title").notNull(),
    variantTitle: text("variant_title"),
    imageKey: text("image_key"),
    unitPriceMinor: integer("unit_price_minor").notNull(),
    quantity: integer("quantity").notNull(),
    discountMinor: integer("discount_minor").notNull().default(0),
    taxRateBps: integer("tax_rate_bps").notNull().default(0),
    taxMinor: integer("tax_minor").notNull().default(0),
    totalMinor: integer("total_minor").notNull(),
    hsCode: text("hs_code"),
    countryOfOrigin: char("country_of_origin", { length: 2 }),
    weightGrams: integer("weight_grams"),
    fulfilledQuantity: integer("fulfilled_quantity").notNull().default(0),
    returnedQuantity: integer("returned_quantity").notNull().default(0),
  },
  (t) => [
    index("order_items_order_idx").on(t.orderId),
    index("order_items_variant_idx").on(t.variantId),
    check("order_items_quantity_positive", sql`quantity > 0`),
    check(
      "order_items_amounts_nonnegative",
      sql`unit_price_minor >= 0 AND discount_minor >= 0 AND tax_minor >= 0 AND total_minor >= 0`,
    ),
    check(
      "order_items_fulfilled_range",
      sql`fulfilled_quantity BETWEEN 0 AND quantity AND returned_quantity BETWEEN 0 AND fulfilled_quantity`,
    ),
    check("order_items_tax_rate_range", sql`tax_rate_bps BETWEEN 0 AND 10000`),
  ],
);

export const couponKinds = ["percent", "fixed", "free_shipping"] as const;

export const coupons = pgTable(
  "coupons",
  {
    id: id(),
    /** Stored in capitals; customers may type it in any case. */
    code: text("code").notNull(),
    description: text("description").notNull().default(""),
    kind: text("kind", { enum: couponKinds }).notNull(),
    /** For percent coupons: 1500 = 15%. */
    percentBps: integer("percent_bps"),
    /** For fixed coupons: the amount and its currency. */
    amountMinor: integer("amount_minor"),
    currencyCode: char("currency_code", { length: 3 }).references(
      () => currencies.code,
    ),
    minSubtotalMinor: integer("min_subtotal_minor"),
    maxRedemptions: integer("max_redemptions"),
    maxPerCustomer: integer("max_per_customer").notNull().default(1),
    redeemedCount: integer("redeemed_count").notNull().default(0),
    appliesTo: jsonb("applies_to").$type<{
      categoryIds?: string[];
      productIds?: string[];
      excludeSaleItems?: boolean;
    }>(),
    marketCodes: jsonb("market_codes").$type<string[]>(),
    startsAt: at("starts_at"),
    endsAt: at("ends_at"),
    isActive: boolean("is_active").notNull().default(true),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("coupons_code_key").on(t.code),
    check(
      "coupons_code_format",
      sql`code = upper(code) AND code ~ '^[A-Z0-9_-]{3,32}$'`,
    ),
    check("coupons_kind_check", inList("kind", couponKinds)),
    check(
      "coupons_kind_values",
      sql`(kind = 'percent' AND percent_bps BETWEEN 1 AND 10000 AND amount_minor IS NULL)
        OR (kind = 'fixed' AND amount_minor > 0 AND currency_code IS NOT NULL AND percent_bps IS NULL)
        OR (kind = 'free_shipping' AND percent_bps IS NULL AND amount_minor IS NULL)`,
    ),
    check(
      "coupons_redeemed_within_max",
      sql`redeemed_count >= 0 AND (max_redemptions IS NULL OR redeemed_count <= max_redemptions)`,
    ),
    check(
      "coupons_window",
      sql`starts_at IS NULL OR ends_at IS NULL OR starts_at < ends_at`,
    ),
  ],
);

export const couponRedemptions = pgTable(
  "coupon_redemptions",
  {
    id: id(),
    couponId: uuid("coupon_id")
      .notNull()
      .references(() => coupons.id, { onDelete: "restrict" }),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    email: text("email").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("coupon_redemptions_coupon_order_key").on(
      t.couponId,
      t.orderId,
    ),
    index("coupon_redemptions_coupon_user_idx").on(t.couponId, t.userId),
    index("coupon_redemptions_coupon_email_idx").on(t.couponId, t.email),
  ],
);

export const promotionKinds = [
  "flash_sale",
  "bundle",
  "buy_x_get_y",
  "free_gift",
  "campaign",
] as const;

/** Automatic offers (no code): flash sales, bundles, gift with purchase. Rules are checked in code. */
export const promotions = pgTable(
  "promotions",
  {
    id: id(),
    kind: text("kind", { enum: promotionKinds }).notNull(),
    title: labels("title"),
    rules: jsonb("rules").$type<Record<string, unknown>>().notNull(),
    marketCodes: jsonb("market_codes").$type<string[]>(),
    priority: integer("priority").notNull().default(0),
    startsAt: at("starts_at").notNull(),
    endsAt: at("ends_at"),
    isActive: boolean("is_active").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("promotions_kind_check", inList("kind", promotionKinds)),
    check("promotions_window", sql`ends_at IS NULL OR starts_at < ends_at`),
    index("promotions_active_window_idx").on(t.isActive, t.startsAt),
  ],
);

/** Staff notes on an order (what was agreed with the customer, packing remarks). Staff only. */
export const orderNotes = pgTable(
  "order_notes",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    authorUserId: uuid("author_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("order_notes_order_idx").on(t.orderId, t.createdAt),
    check("order_notes_body_length", sql`char_length(body) BETWEEN 1 AND 2000`),
  ],
);
