import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  uniqueIndex,
  uuid,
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
import { taxClasses } from "./catalog";
import { orders } from "./commerce";
import { countries, currencies, markets } from "./geo";
import { users } from "./identity";
import { refunds } from "./payments";

export const taxSchemes = [
  "domestic",
  "eu_oss",
  "eu_ioss",
  "uk_low_value",
  "export_zero",
  "other",
] as const;

/*
 * Tax rates are configuration, entered and reviewed by the owner with an accountant. Nothing is
 * assumed: a rule starts inactive, and "reviewed_at" records when someone checked it against the
 * current law of that country. The store makes no compliance claim on its own.
 */
export const taxRules = pgTable(
  "tax_rules",
  {
    id: id(),
    /** A country rule wins over a market-wide rule. */
    countryCode: char("country_code", { length: 2 }).references(
      () => countries.code,
    ),
    marketCode: text("market_code").references(() => markets.code),
    region: text("region"),
    taxClass: text("tax_class", { enum: taxClasses })
      .notNull()
      .default("standard"),
    /** 1800 = 18%. */
    rateBps: integer("rate_bps").notNull(),
    name: labels("name"),
    scheme: text("scheme", { enum: taxSchemes }).notNull(),
    appliesToShipping: boolean("applies_to_shipping").notNull().default(true),
    isActive: boolean("is_active").notNull().default(false),
    validFrom: date("valid_from").notNull(),
    validTo: date("valid_to"),
    reviewedAt: at("reviewed_at"),
    reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("tax_rules_lookup_idx").on(t.countryCode, t.taxClass, t.validFrom),
    index("tax_rules_market_idx").on(t.marketCode, t.taxClass, t.validFrom),
    check(
      "tax_rules_scope",
      sql`country_code IS NOT NULL OR market_code IS NOT NULL`,
    ),
    check("tax_rules_rate_range", sql`rate_bps BETWEEN 0 AND 10000`),
    check("tax_rules_window", sql`valid_to IS NULL OR valid_from < valid_to`),
    check("tax_rules_scheme_check", inList("scheme", taxSchemes)),
    check("tax_rules_tax_class_check", inList("tax_class", taxClasses)),
  ],
);

export const invoiceKinds = ["invoice", "credit_note"] as const;
export const invoiceStatuses = [
  "issuing",
  "issued",
  "failed",
  "unknown",
] as const;
export const invoiceProviders = ["morning"] as const;

/*
 * Tax invoices and credit notes. Israeli tax documents must come from registered invoicing software,
 * so the store does not number them itself: an invoicing service (Morning) issues each one and this
 * table records what was issued, for which order or refund, and where the customer can open it.
 * A row is written ("issuing") before the service is asked, so a lost answer is never sent twice
 * without someone checking ("unknown"). Issued rows cannot be changed or deleted (migration 0006).
 */
export const invoiceDocuments = pgTable(
  "invoice_documents",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    /** Credit notes only: the refund it records. */
    refundId: uuid("refund_id").references(() => refunds.id, {
      onDelete: "restrict",
    }),
    kind: text("kind", { enum: invoiceKinds }).notNull(),
    provider: text("provider", { enum: invoiceProviders }).notNull(),
    /** The payment's mode: test documents come from the service's sandbox and are not real. */
    environment: text("environment", { enum: environments }).notNull(),
    status: text("status", { enum: invoiceStatuses })
      .notNull()
      .default("issuing"),
    providerDocumentId: text("provider_document_id"),
    /** The service's own document type, e.g. 320 (tax invoice / receipt), 330 (credit invoice). */
    documentType: smallint("document_type"),
    number: text("number"),
    /** The document's language: the services issue Hebrew and English documents. */
    lang: text("lang").notNull(),
    currencyCode: char("currency_code", { length: 3 })
      .notNull()
      .references(() => currencies.code),
    amountMinor: integer("amount_minor").notNull(),
    taxMinor: integer("tax_minor").notNull().default(0),
    /** Where the document can be opened: the original and copies per language. */
    links: jsonb("links").$type<{
      origin?: string;
      he?: string;
      en?: string;
    }>(),
    error: text("error"),
    issuedAt: at("issued_at"),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("invoice_documents_order_idx").on(t.orderId, t.createdAt),
    uniqueIndex("invoice_documents_order_invoice_key")
      .on(t.orderId)
      .where(sql`kind = 'invoice' AND status <> 'failed'`),
    uniqueIndex("invoice_documents_refund_key")
      .on(t.refundId)
      .where(sql`refund_id IS NOT NULL AND status <> 'failed'`),
    uniqueIndex("invoice_documents_provider_key").on(
      t.provider,
      t.environment,
      t.providerDocumentId,
    ),
    check("invoice_documents_kind_check", inList("kind", invoiceKinds)),
    check("invoice_documents_status_check", inList("status", invoiceStatuses)),
    check(
      "invoice_documents_provider_check",
      inList("provider", invoiceProviders),
    ),
    check(
      "invoice_documents_environment_check",
      inList("environment", environments),
    ),
    check("invoice_documents_lang_check", inList("lang", ["he", "en"])),
    check(
      "invoice_documents_amounts_nonnegative",
      sql`amount_minor >= 0 AND tax_minor >= 0`,
    ),
    check(
      "invoice_documents_credit_has_refund",
      sql`(kind = 'credit_note') = (refund_id IS NOT NULL)`,
    ),
    check(
      "invoice_documents_issued_complete",
      sql`status <> 'issued' OR (provider_document_id IS NOT NULL AND number IS NOT NULL AND issued_at IS NOT NULL)`,
    ),
  ],
);
