import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  date,
  index,
  integer,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  at,
  bytea,
  createdAt,
  environments,
  id,
  inList,
  labels,
  updatedAt,
} from "./_shared";
import { orderItems, orders, incoterms } from "./commerce";
import { countries, currencies } from "./geo";
import { users } from "./identity";
import { webhookEvents } from "./payments";

export const carrierCodes = [
  "hfd",
  "israel_post",
  "dhl_express",
  "ups",
  "fedex",
] as const;

/** Which carriers are switched on, per environment, and what each can do. Keys live in env vars. */
export const shippingCarriers = pgTable(
  "shipping_carriers",
  {
    code: text("code").notNull(),
    environment: text("environment", { enum: environments }).notNull(),
    isEnabled: boolean("is_enabled").notNull().default(false),
    displayName: labels("display_name"),
    supportsRates: boolean("supports_rates").notNull().default(false),
    supportsLabels: boolean("supports_labels").notNull().default(false),
    supportsTracking: boolean("supports_tracking").notNull().default(false),
    supportsPickupPoints: boolean("supports_pickup_points")
      .notNull()
      .default(false),
    supportsWebhooks: boolean("supports_webhooks").notNull().default(false),
    supportsCancellation: boolean("supports_cancellation")
      .notNull()
      .default(false),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.code, t.environment] }),
    check(
      "shipping_carriers_environment_check",
      inList("environment", environments),
    ),
  ],
);

export const shippingZones = pgTable("shipping_zones", {
  id: id(),
  code: text("code").notNull().unique(),
  name: labels("name"),
  isActive: boolean("is_active").notNull().default(false),
  sort: smallint("sort").notNull().default(0),
  updatedAt: updatedAt(),
});

/** A country belongs to at most one zone. */
export const shippingZoneCountries = pgTable(
  "shipping_zone_countries",
  {
    zoneId: uuid("zone_id")
      .notNull()
      .references(() => shippingZones.id, { onDelete: "cascade" }),
    countryCode: char("country_code", { length: 2 })
      .notNull()
      .references(() => countries.code),
  },
  (t) => [
    primaryKey({ columns: [t.zoneId, t.countryCode] }),
    uniqueIndex("shipping_zone_countries_country_key").on(t.countryCode),
  ],
);

export const shippingMethodKinds = ["standard", "express", "pickup"] as const;
export const rateSources = ["manual", "carrier"] as const;

/**
 * What the customer chooses at checkout. "carrier" methods ask the carrier's API for the price and
 * delivery estimate and are hidden when it does not answer. "manual" methods use the price and
 * delivery days the store set, and say so: they are never shown as carrier quotes.
 */
export const shippingMethods = pgTable(
  "shipping_methods",
  {
    id: id(),
    zoneId: uuid("zone_id")
      .notNull()
      .references(() => shippingZones.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    name: labels("name"),
    kind: text("kind", { enum: shippingMethodKinds }).notNull(),
    rateSource: text("rate_source", { enum: rateSources }).notNull(),
    carrierCode: text("carrier_code"),
    carrierService: text("carrier_service"),
    incoterm: text("incoterm", { enum: incoterms }),
    currencyCode: char("currency_code", { length: 3 }).references(
      () => currencies.code,
    ),
    priceMinor: integer("price_minor"),
    freeOverMinor: integer("free_over_minor"),
    minDeliveryDays: smallint("min_delivery_days"),
    maxDeliveryDays: smallint("max_delivery_days"),
    maxWeightGrams: integer("max_weight_grams"),
    isActive: boolean("is_active").notNull().default(false),
    sort: smallint("sort").notNull().default(0),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("shipping_methods_zone_code_key").on(t.zoneId, t.code),
    check("shipping_methods_kind_check", inList("kind", shippingMethodKinds)),
    check(
      "shipping_methods_rate_source_check",
      inList("rate_source", rateSources),
    ),
    check(
      "shipping_methods_incoterm_check",
      sql`incoterm IS NULL OR incoterm IN ('DAP', 'DDP')`,
    ),
    check(
      "shipping_methods_source_fields",
      sql`(rate_source = 'manual' AND price_minor IS NOT NULL AND price_minor >= 0 AND currency_code IS NOT NULL)
        OR (rate_source = 'carrier' AND carrier_code IS NOT NULL)`,
    ),
    check(
      "shipping_methods_days_range",
      sql`min_delivery_days IS NULL OR max_delivery_days IS NULL OR (min_delivery_days >= 0 AND min_delivery_days <= max_delivery_days)`,
    ),
  ],
);

/**
 * A price a carrier's rate API gave for one shipping method, one destination and one parcel. The
 * checkout shows it and the order charges exactly it while it is fresh; an expired quote is asked
 * for again, never reused or guessed.
 */
export const shippingQuotes = pgTable(
  "shipping_quotes",
  {
    id: id(),
    methodId: uuid("method_id")
      .notNull()
      .references(() => shippingMethods.id, { onDelete: "cascade" }),
    carrierCode: text("carrier_code").notNull(),
    environment: text("environment", { enum: environments }).notNull(),
    /** SHA-256 of what was asked: destination, parcel, contents value and currency. */
    requestHash: text("request_hash").notNull(),
    service: text("service").notNull(),
    serviceName: text("service_name"),
    /** What the carrier charges, in the currency it answered in. */
    carrierCurrency: char("carrier_currency", { length: 3 }).notNull(),
    carrierAmountMinor: integer("carrier_amount_minor").notNull(),
    /** What the customer pays, in the bag's currency (converted with the owner's exchange rate). */
    currencyCode: char("currency_code", { length: 3 })
      .notNull()
      .references(() => currencies.code),
    amountMinor: integer("amount_minor").notNull(),
    exchangeRate: numeric("exchange_rate", { precision: 20, scale: 10 }),
    /** Only from the carrier. Never estimated by the store. */
    estimateFrom: date("estimate_from"),
    estimateTo: date("estimate_to"),
    transitDays: smallint("transit_days"),
    expiresAt: at("expires_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("shipping_quotes_lookup_idx").on(
      t.methodId,
      t.requestHash,
      t.expiresAt,
    ),
    check(
      "shipping_quotes_environment_check",
      inList("environment", environments),
    ),
    check(
      "shipping_quotes_amounts_nonnegative",
      sql`amount_minor >= 0 AND carrier_amount_minor >= 0`,
    ),
  ],
);

export const shipmentBookings = ["api", "manual"] as const;

export const shipmentStatuses = [
  "pending",
  "label_created",
  "registered",
  "in_transit",
  "out_for_delivery",
  "delivered",
  "exception",
  "returned_to_sender",
  "cancelled",
] as const;

export const shipments = pgTable(
  "shipments",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    /** True for a return parcel travelling back to the store. */
    isReturn: boolean("is_return").notNull().default(false),
    carrierCode: text("carrier_code").notNull(),
    environment: text("environment", { enum: environments }).notNull(),
    /** "api": booked through the carrier's API by this store. "manual": booked in the carrier's own system, tracking number typed in. */
    bookedVia: text("booked_via", { enum: shipmentBookings })
      .notNull()
      .default("api"),
    service: text("service"),
    serviceName: text("service_name"),
    status: text("status", { enum: shipmentStatuses })
      .notNull()
      .default("pending"),
    /** The carrier's latest words for where the parcel is, as it gave them. */
    statusDetail: text("status_detail"),
    lastTrackedAt: at("last_tracked_at"),
    carrierShipmentId: text("carrier_shipment_id"),
    trackingNumber: text("tracking_number"),
    trackingUrl: text("tracking_url"),
    labelStorageKey: text("label_storage_key"),
    incoterm: text("incoterm", { enum: incoterms }),
    declaredValueMinor: integer("declared_value_minor"),
    declaredCurrency: char("declared_currency", { length: 3 }).references(
      () => currencies.code,
    ),
    weightGrams: integer("weight_grams"),
    lengthMm: integer("length_mm"),
    widthMm: integer("width_mm"),
    heightMm: integer("height_mm"),
    pickupPointId: text("pickup_point_id"),
    /** Only from the carrier. Never estimated by the store. */
    carrierEstimateFrom: date("carrier_estimate_from"),
    carrierEstimateTo: date("carrier_estimate_to"),
    shippedAt: at("shipped_at"),
    deliveredAt: at("delivered_at"),
    cancelledAt: at("cancelled_at"),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("shipments_order_idx").on(t.orderId),
    index("shipments_status_idx").on(t.status),
    uniqueIndex("shipments_carrier_tracking_key").on(
      t.carrierCode,
      t.trackingNumber,
    ),
    check("shipments_status_check", inList("status", shipmentStatuses)),
    check("shipments_environment_check", inList("environment", environments)),
    check("shipments_booked_via_check", inList("booked_via", shipmentBookings)),
    index("shipments_tracking_queue_idx")
      .on(t.lastTrackedAt)
      .where(
        sql`status NOT IN ('delivered', 'cancelled', 'returned_to_sender') AND tracking_number IS NOT NULL`,
      ),
    check(
      "shipments_incoterm_check",
      sql`incoterm IS NULL OR incoterm IN ('DAP', 'DDP')`,
    ),
  ],
);

export const shipmentItems = pgTable(
  "shipment_items",
  {
    shipmentId: uuid("shipment_id")
      .notNull()
      .references(() => shipments.id, { onDelete: "cascade" }),
    orderItemId: uuid("order_item_id")
      .notNull()
      .references(() => orderItems.id, { onDelete: "restrict" }),
    quantity: integer("quantity").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.shipmentId, t.orderItemId] }),
    check("shipment_items_quantity_positive", sql`quantity > 0`),
  ],
);

export const shipmentDocumentKinds = ["label", "customs_invoice"] as const;

/** Labels and customs papers the carrier returned. Staff only; never served to the public. */
export const shipmentDocuments = pgTable(
  "shipment_documents",
  {
    id: id(),
    shipmentId: uuid("shipment_id")
      .notNull()
      .references(() => shipments.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: shipmentDocumentKinds }).notNull(),
    contentType: text("content_type").notNull(),
    data: bytea("data").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("shipment_documents_shipment_idx").on(t.shipmentId),
    check(
      "shipment_documents_kind_check",
      inList("kind", shipmentDocumentKinds),
    ),
    check(
      "shipment_documents_content_type_check",
      sql`content_type IN ('application/pdf', 'image/gif', 'image/png', 'application/zpl')`,
    ),
  ],
);

export const shipmentEventSources = ["webhook", "poll", "manual"] as const;

export const shipmentEvents = pgTable(
  "shipment_events",
  {
    id: id(),
    shipmentId: uuid("shipment_id")
      .notNull()
      .references(() => shipments.id, { onDelete: "cascade" }),
    status: text("status", { enum: shipmentStatuses }).notNull(),
    carrierStatusCode: text("carrier_status_code").notNull().default(""),
    description: text("description"),
    location: text("location"),
    occurredAt: at("occurred_at").notNull(),
    source: text("source", { enum: shipmentEventSources }).notNull(),
    webhookEventId: uuid("webhook_event_id").references(
      () => webhookEvents.id,
      { onDelete: "set null" },
    ),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("shipment_events_dedupe_key").on(
      t.shipmentId,
      t.occurredAt,
      t.carrierStatusCode,
    ),
    index("shipment_events_shipment_idx").on(t.shipmentId, t.occurredAt),
    check("shipment_events_status_check", inList("status", shipmentStatuses)),
    check(
      "shipment_events_source_check",
      inList("source", shipmentEventSources),
    ),
  ],
);
