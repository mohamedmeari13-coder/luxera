import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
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
} from "drizzle-orm/pg-core";
import { at, createdAt, id, inList, localeCheck, updatedAt } from "./_shared";
import { products } from "./catalog";
import { orderItems, orders } from "./commerce";
import { users } from "./identity";
import { shipments } from "./shipping";

export const reviewStatuses = ["pending", "approved", "rejected"] as const;

/** Reviews come from customers who received the item; each is checked by staff before it shows. */
export const reviews = pgTable(
  "reviews",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    orderItemId: uuid("order_item_id").references(() => orderItems.id, {
      onDelete: "set null",
    }),
    rating: smallint("rating").notNull(),
    title: text("title"),
    body: text("body").notNull(),
    locale: text("locale").notNull(),
    authorName: text("author_name").notNull(),
    status: text("status", { enum: reviewStatuses })
      .notNull()
      .default("pending"),
    rejectionReason: text("rejection_reason"),
    moderatedByUserId: uuid("moderated_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    moderatedAt: at("moderated_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("reviews_order_item_key").on(t.orderItemId),
    index("reviews_product_status_idx").on(t.productId, t.status, t.createdAt),
    check("reviews_rating_range", sql`rating BETWEEN 1 AND 5`),
    check("reviews_status_check", inList("status", reviewStatuses)),
    check("reviews_locale_check", localeCheck()),
  ],
);

export const channels = ["email", "sms", "whatsapp"] as const;
export const purposes = ["transactional", "marketing"] as const;
export const notificationStatuses = [
  "queued",
  "sending",
  "sent",
  "delivered",
  "read",
  "failed",
  "cancelled",
] as const;

/**
 * The outbox: every message the store sends, in the customer's language. A background worker sends
 * queued rows, retries failures with backoff, and records delivery reports from the provider.
 * Marketing rows are only created when notification_preferences holds a current consent.
 */
export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    orderId: uuid("order_id").references(() => orders.id, {
      onDelete: "set null",
    }),
    channel: text("channel", { enum: channels }).notNull(),
    purpose: text("purpose", { enum: purposes }).notNull(),
    template: text("template").notNull(),
    locale: text("locale").notNull(),
    recipient: text("recipient").notNull(),
    payload: jsonb("payload")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    status: text("status", { enum: notificationStatuses })
      .notNull()
      .default("queued"),
    provider: text("provider"),
    providerMessageId: text("provider_message_id"),
    attempts: smallint("attempts").notNull().default(0),
    maxAttempts: smallint("max_attempts").notNull().default(5),
    nextAttemptAt: at("next_attempt_at").notNull().defaultNow(),
    lastError: text("last_error"),
    /** Prevents sending the same message twice, e.g. "order-confirmation:<order id>". */
    dedupeKey: text("dedupe_key"),
    /** The campaign a marketing message belongs to. */
    campaignId: uuid("campaign_id").references(
      (): AnyPgColumn => marketingCampaigns.id,
      { onDelete: "set null" },
    ),
    createdAt: createdAt(),
    sentAt: at("sent_at"),
    deliveredAt: at("delivered_at"),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("notifications_queue_idx").on(t.status, t.nextAttemptAt),
    index("notifications_user_idx").on(t.userId, t.createdAt),
    index("notifications_provider_message_idx").on(
      t.provider,
      t.providerMessageId,
    ),
    uniqueIndex("notifications_dedupe_key").on(t.dedupeKey),
    index("notifications_campaign_idx").on(t.campaignId, t.status),
    check("notifications_channel_check", inList("channel", channels)),
    check("notifications_purpose_check", inList("purpose", purposes)),
    check("notifications_status_check", inList("status", notificationStatuses)),
    check("notifications_locale_check", localeCheck()),
  ],
);

/** Consent per channel and purpose, with when and how it was given or withdrawn. */
export const notificationPreferences = pgTable(
  "notification_preferences",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    channel: text("channel", { enum: channels }).notNull(),
    purpose: text("purpose", { enum: purposes }).notNull(),
    isEnabled: boolean("is_enabled").notNull(),
    consentAt: at("consent_at"),
    consentSource: text("consent_source"),
    consentTextVersion: text("consent_text_version"),
    withdrawnAt: at("withdrawn_at"),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.channel, t.purpose] }),
    check(
      "notification_preferences_channel_check",
      inList("channel", channels),
    ),
    check(
      "notification_preferences_purpose_check",
      inList("purpose", purposes),
    ),
    check(
      "notification_preferences_marketing_consent",
      sql`purpose <> 'marketing' OR NOT is_enabled OR consent_at IS NOT NULL`,
    ),
  ],
);

export const subscriptionStatuses = [
  "pending",
  "confirmed",
  "unsubscribed",
] as const;

/** Double opt-in: an address receives campaigns only after it confirms from the email it received. */
export const newsletterSubscriptions = pgTable(
  "newsletter_subscriptions",
  {
    id: id(),
    email: text("email").notNull(),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    locale: text("locale").notNull(),
    status: text("status", { enum: subscriptionStatuses })
      .notNull()
      .default("pending"),
    confirmTokenHash: text("confirm_token_hash"),
    /** Unused since phase H: unsubscribe and confirmation links are signed, not stored. */
    unsubscribeTokenHash: text("unsubscribe_token_hash"),
    consentTextVersion: text("consent_text_version").notNull(),
    source: text("source").notNull(),
    createdAt: createdAt(),
    /** The latest sign-up request: its confirmation email is signed with this time. */
    requestedAt: at("requested_at").notNull().defaultNow(),
    confirmedAt: at("confirmed_at"),
    unsubscribedAt: at("unsubscribed_at"),
  },
  (t) => [
    uniqueIndex("newsletter_subscriptions_email_key").on(t.email),
    uniqueIndex("newsletter_subscriptions_unsubscribe_key").on(
      t.unsubscribeTokenHash,
    ),
    check(
      "newsletter_subscriptions_email_lowercase",
      sql`email = lower(email)`,
    ),
    check(
      "newsletter_subscriptions_status_check",
      inList("status", subscriptionStatuses),
    ),
    check("newsletter_subscriptions_locale_check", localeCheck()),
  ],
);

export const campaignStatuses = [
  "draft",
  "sending",
  "sent",
  "cancelled",
] as const;

/** Per language: what the campaign says. WhatsApp campaigns name a template Meta approved. */
export type CampaignContent = {
  email?: Partial<
    Record<
      "en" | "ar" | "he",
      {
        subject: string;
        body: string;
        buttonLabel?: string;
        buttonUrl?: string;
      }
    >
  >;
  sms?: Partial<Record<"en" | "ar" | "he", string>>;
  whatsappTemplate?: string;
};

/**
 * A message to everyone who agreed to marketing on one channel, each in their own language. Sending
 * queues one outbox row per person; whoever withdraws consent before their turn is skipped.
 */
export const marketingCampaigns = pgTable(
  "marketing_campaigns",
  {
    id: id(),
    name: text("name").notNull(),
    channel: text("channel", { enum: channels }).notNull(),
    status: text("status", { enum: campaignStatuses })
      .notNull()
      .default("draft"),
    content: jsonb("content").$type<CampaignContent>().notNull().default({}),
    /** How many people were queued when it was sent. */
    audienceSize: integer("audience_size"),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    sentByUserId: uuid("sent_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    sentAt: at("sent_at"),
  },
  (t) => [
    index("marketing_campaigns_created_idx").on(t.createdAt),
    check("marketing_campaigns_channel_check", inList("channel", channels)),
    check(
      "marketing_campaigns_status_check",
      inList("status", campaignStatuses),
    ),
  ],
);

/** Six-digit codes sent by SMS to confirm a phone number. Only a hash is kept. */
export const phoneCodes = pgTable(
  "phone_codes",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    phone: text("phone").notNull(),
    codeHash: text("code_hash").notNull(),
    attempts: smallint("attempts").notNull().default(0),
    expiresAt: at("expires_at").notNull(),
    usedAt: at("used_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("phone_codes_user_idx").on(t.userId, t.createdAt),
    check("phone_codes_phone_e164", sql`phone ~ '^\\+[1-9][0-9]{6,14}$'`),
  ],
);

export const returnStatuses = [
  "requested",
  "approved",
  "rejected",
  "awaiting_item",
  "received",
  "refunded",
  "exchanged",
  "closed",
] as const;
export const returnResolutions = [
  "refund",
  "exchange",
  "store_credit",
] as const;

export const returns = pgTable(
  "returns",
  {
    id: id(),
    number: text("number").notNull(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    status: text("status", { enum: returnStatuses })
      .notNull()
      .default("requested"),
    resolution: text("resolution", { enum: returnResolutions }).notNull(),
    reason: text("reason").notNull(),
    customerNote: text("customer_note"),
    staffNote: text("staff_note"),
    returnShipmentId: uuid("return_shipment_id").references(
      () => shipments.id,
      { onDelete: "set null" },
    ),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    closedAt: at("closed_at"),
  },
  (t) => [
    uniqueIndex("returns_number_key").on(t.number),
    index("returns_order_idx").on(t.orderId),
    index("returns_status_idx").on(t.status, t.createdAt),
    check("returns_status_check", inList("status", returnStatuses)),
    check("returns_resolution_check", inList("resolution", returnResolutions)),
  ],
);

export const itemConditions = ["unopened", "like_new", "damaged"] as const;

export const returnItems = pgTable(
  "return_items",
  {
    returnId: uuid("return_id")
      .notNull()
      .references(() => returns.id, { onDelete: "cascade" }),
    orderItemId: uuid("order_item_id")
      .notNull()
      .references(() => orderItems.id, { onDelete: "restrict" }),
    quantity: integer("quantity").notNull(),
    reason: text("reason"),
    condition: text("condition", { enum: itemConditions }),
    restocked: boolean("restocked").notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.returnId, t.orderItemId] }),
    check("return_items_quantity_positive", sql`quantity > 0`),
    check(
      "return_items_condition_check",
      sql`condition IS NULL OR ${inList("condition", itemConditions)}`,
    ),
  ],
);

export const loyaltyReasons = [
  "order_earned",
  "order_spent",
  "spend_returned",
  "refund_reversed",
  "referral_reward",
  "referral_welcome",
  "staff_adjustment",
] as const;

/**
 * Every change to a customer's points, with its reason. The balance on customer_profiles is the sum
 * of these rows; each automatic entry has a dedupe key so a retried event never counts twice.
 */
export const loyaltyEntries = pgTable(
  "loyalty_entries",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    points: integer("points").notNull(),
    reason: text("reason", { enum: loyaltyReasons }).notNull(),
    orderId: uuid("order_id").references(() => orders.id, {
      onDelete: "set null",
    }),
    note: text("note"),
    dedupeKey: text("dedupe_key"),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
  },
  (t) => [
    index("loyalty_entries_user_idx").on(t.userId, t.createdAt),
    uniqueIndex("loyalty_entries_dedupe_key").on(t.dedupeKey),
    check("loyalty_entries_reason_check", inList("reason", loyaltyReasons)),
    check("loyalty_entries_points_nonzero", sql`points <> 0`),
  ],
);
