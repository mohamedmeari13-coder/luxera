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
  createdAt,
  environments,
  id,
  inList,
  labels,
  updatedAt,
} from "./_shared";
import { orders } from "./commerce";
import { returns } from "./engagement";
import { currencies } from "./geo";
import { users } from "./identity";

/*
 * Payments are only marked paid from a verified server-side event (signed webhook or a direct query
 * to the provider), never from the customer's browser returning to the store. Card numbers and CVV
 * never reach this database: customers pay on the provider's hosted page or tokenized fields.
 */

export const paymentProviderCodes = [
  "payplus",
  "tranzila",
  "cardcom",
  "grow",
  "paypal",
  "stripe",
] as const;

/**
 * Which providers are switched on, per environment, and for which currencies and countries.
 * Keys and secrets are NOT here: they live in server environment variables, one set per environment.
 */
export const paymentProviders = pgTable(
  "payment_providers",
  {
    code: text("code").notNull(),
    environment: text("environment", { enum: environments }).notNull(),
    isEnabled: boolean("is_enabled").notNull().default(false),
    displayName: labels("display_name"),
    supportedCurrencies: jsonb("supported_currencies")
      .$type<string[]>()
      .notNull()
      .default([]),
    /** Null means every country the store ships to. */
    supportedCountries: jsonb("supported_countries").$type<string[] | null>(),
    supportedMethods: jsonb("supported_methods")
      .$type<string[]>()
      .notNull()
      .default([]),
    sort: smallint("sort").notNull().default(0),
    /** Owner's choices for this provider, e.g. { maxInstallments: 6 } (shekel orders only). */
    settings: jsonb("settings")
      .$type<{ maxInstallments?: number }>()
      .notNull()
      .default({}),
    updatedByUserId: uuid("updated_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.code, t.environment] }),
    check(
      "payment_providers_environment_check",
      inList("environment", environments),
    ),
  ],
);

export const paymentAttemptStatuses = [
  "created",
  "pending",
  "requires_action",
  "authorized",
  "captured",
  "partially_refunded",
  "refunded",
  "failed",
  "cancelled",
  "expired",
] as const;

/** One attempt to pay an order. A failed attempt stays; a retry is a new row. */
export const payments = pgTable(
  "payments",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    provider: text("provider").notNull(),
    environment: text("environment", { enum: environments }).notNull(),
    providerPaymentId: text("provider_payment_id"),
    status: text("status", { enum: paymentAttemptStatuses })
      .notNull()
      .default("created"),
    method: text("method"),
    cardBrand: text("card_brand"),
    cardLast4: char("card_last4", { length: 4 }),
    installments: smallint("installments"),
    amountMinor: integer("amount_minor").notNull(),
    currencyCode: char("currency_code", { length: 3 })
      .notNull()
      .references(() => currencies.code),
    capturedMinor: integer("captured_minor").notNull().default(0),
    refundedMinor: integer("refunded_minor").notNull().default(0),
    /** Sent to the provider so a repeated request cannot create a second charge. */
    idempotencyKey: text("idempotency_key").notNull(),
    attempt: smallint("attempt").notNull().default(1),
    failureCode: text("failure_code"),
    failureMessage: text("failure_message"),
    /**
     * References the provider needs later (e.g. a process token to look the payment up). Never card
     * data, never keys.
     */
    providerData: jsonb("provider_data")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    /** SHA-256 of the secret put in this payment's callback address, for providers that do not sign. */
    callbackKeyHash: text("callback_key_hash"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("payments_idempotency_key").on(t.idempotencyKey),
    index("payments_status_idx").on(t.status, t.createdAt),
    uniqueIndex("payments_provider_reference_key").on(
      t.provider,
      t.environment,
      t.providerPaymentId,
    ),
    index("payments_order_idx").on(t.orderId),
    check("payments_status_check", inList("status", paymentAttemptStatuses)),
    check("payments_environment_check", inList("environment", environments)),
    check("payments_amount_positive", sql`amount_minor > 0`),
    check(
      "payments_captured_range",
      sql`captured_minor BETWEEN 0 AND amount_minor`,
    ),
    check(
      "payments_refunded_range",
      sql`refunded_minor BETWEEN 0 AND captured_minor`,
    ),
    check(
      "payments_last4_digits",
      sql`card_last4 IS NULL OR card_last4 ~ '^[0-9]{4}$'`,
    ),
    check(
      "payments_installments_range",
      sql`installments IS NULL OR installments BETWEEN 1 AND 36`,
    ),
  ],
);

export const webhookStatuses = [
  "received",
  "processed",
  "ignored",
  "failed",
] as const;

/**
 * Every incoming provider or carrier event, stored before it is acted on. The unique key makes a
 * repeated delivery of the same event a no-op (idempotency and replay protection).
 */
export const webhookEvents = pgTable(
  "webhook_events",
  {
    id: id(),
    provider: text("provider").notNull(),
    environment: text("environment", { enum: environments }).notNull(),
    eventId: text("event_id").notNull(),
    eventType: text("event_type").notNull(),
    signatureValid: boolean("signature_valid").notNull(),
    status: text("status", { enum: webhookStatuses })
      .notNull()
      .default("received"),
    attempts: integer("attempts").notNull().default(0),
    error: text("error"),
    /** The event with secrets and personal fields removed. */
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    payloadSha256: text("payload_sha256").notNull(),
    receivedAt: at("received_at").notNull().defaultNow(),
    processedAt: at("processed_at"),
  },
  (t) => [
    uniqueIndex("webhook_events_provider_event_key").on(
      t.provider,
      t.environment,
      t.eventId,
    ),
    index("webhook_events_status_idx").on(t.status, t.receivedAt),
    check("webhook_events_status_check", inList("status", webhookStatuses)),
    check(
      "webhook_events_environment_check",
      inList("environment", environments),
    ),
  ],
);

export const paymentEventSources = [
  "webhook",
  "provider_query",
  "admin",
  "system",
] as const;

/** The audit trail of a payment: each status change, where it came from, and who did it. */
export const paymentEvents = pgTable(
  "payment_events",
  {
    id: id(),
    paymentId: uuid("payment_id")
      .notNull()
      .references(() => payments.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    fromStatus: text("from_status"),
    toStatus: text("to_status"),
    amountMinor: integer("amount_minor"),
    currencyCode: char("currency_code", { length: 3 }),
    source: text("source", { enum: paymentEventSources }).notNull(),
    webhookEventId: uuid("webhook_event_id").references(
      () => webhookEvents.id,
      { onDelete: "set null" },
    ),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    data: jsonb("data").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [
    index("payment_events_payment_idx").on(t.paymentId, t.createdAt),
    check("payment_events_source_check", inList("source", paymentEventSources)),
  ],
);

export const refundStatuses = [
  "requested",
  "pending",
  "succeeded",
  "failed",
  "cancelled",
] as const;

export const refunds = pgTable(
  "refunds",
  {
    id: id(),
    paymentId: uuid("payment_id")
      .notNull()
      .references(() => payments.id, { onDelete: "restrict" }),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    returnId: uuid("return_id").references((): AnyPgColumn => returns.id, {
      onDelete: "set null",
    }),
    amountMinor: integer("amount_minor").notNull(),
    currencyCode: char("currency_code", { length: 3 })
      .notNull()
      .references(() => currencies.code),
    reason: text("reason").notNull(),
    status: text("status", { enum: refundStatuses })
      .notNull()
      .default("requested"),
    providerRefundId: text("provider_refund_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    failureMessage: text("failure_message"),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
    completedAt: at("completed_at"),
  },
  (t) => [
    uniqueIndex("refunds_idempotency_key").on(t.idempotencyKey),
    index("refunds_payment_idx").on(t.paymentId),
    index("refunds_order_idx").on(t.orderId),
    check("refunds_amount_positive", sql`amount_minor > 0`),
    check("refunds_status_check", inList("status", refundStatuses)),
  ],
);
