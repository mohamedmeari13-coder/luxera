import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  index,
  numeric,
  pgTable,
  smallint,
  text,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import {
  at,
  createdAt,
  id,
  inList,
  labels,
  localeCheck,
  updatedAt,
} from "./_shared";

export const roundingRules = [
  "none",
  "whole",
  "ninety",
  "ninety_nine",
] as const;

/** ILS, EUR, GBP, USD at launch. One of them is the base currency for prices and reports. */
export const currencies = pgTable(
  "currencies",
  {
    code: char("code", { length: 3 }).primaryKey(),
    minorUnits: smallint("minor_units").notNull().default(2),
    isActive: boolean("is_active").notNull().default(false),
    isBase: boolean("is_base").notNull().default(false),
    /** How a converted price is rounded: 1,249.37 → 1,249 ("whole") or 1,249.90 ("ninety"). */
    rounding: text("rounding", { enum: roundingRules })
      .notNull()
      .default("whole"),
    sort: smallint("sort").notNull().default(0),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("currencies_code_format", sql`code ~ '^[A-Z]{3}$'`),
    check("currencies_minor_units_range", sql`minor_units BETWEEN 0 AND 4`),
    check("currencies_rounding_check", inList("rounding", roundingRules)),
    uniqueIndex("currencies_single_base")
      .on(t.isBase)
      .where(sql`is_base`),
  ],
);

/** Groups of countries sharing a currency, tax approach and price list: IL, EU, UK, INTL. */
export const markets = pgTable(
  "markets",
  {
    code: text("code").primaryKey(),
    name: labels("name"),
    defaultCurrency: char("default_currency", { length: 3 })
      .notNull()
      .references(() => currencies.code),
    defaultLocale: text("default_locale").notNull(),
    /** Whether shelf prices in this market already include VAT (Israel, EU, UK: yes; US-style: no). */
    pricesIncludeTax: boolean("prices_include_tax").notNull().default(true),
    isActive: boolean("is_active").notNull().default(false),
    sort: smallint("sort").notNull().default(0),
    updatedAt: updatedAt(),
  },
  () => [
    check("markets_code_format", sql`code ~ '^[A-Z]{2,8}$'`),
    check("markets_locale_check", localeCheck("default_locale")),
  ],
);

export const countries = pgTable(
  "countries",
  {
    code: char("code", { length: 2 }).primaryKey(),
    marketCode: text("market_code")
      .notNull()
      .references(() => markets.code),
    /** Off until the owner opens shipping to this country and gives it a shipping zone. */
    isShippingEnabled: boolean("is_shipping_enabled").notNull().default(false),
    isBillingEnabled: boolean("is_billing_enabled").notNull().default(true),
    isEuMember: boolean("is_eu_member").notNull().default(false),
    postalCodeRequired: boolean("postal_code_required").notNull().default(true),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("countries_code_format", sql`code ~ '^[A-Z]{2}$'`),
    index("countries_market_idx").on(t.marketCode),
  ],
);

/** 1 base = rate quote. Manual or from a feed; each row is kept, so old orders can be explained. */
export const exchangeRates = pgTable(
  "exchange_rates",
  {
    id: id(),
    baseCurrency: char("base_currency", { length: 3 })
      .notNull()
      .references(() => currencies.code),
    quoteCurrency: char("quote_currency", { length: 3 })
      .notNull()
      .references(() => currencies.code),
    rate: numeric("rate", { precision: 20, scale: 10 }).notNull(),
    source: text("source").notNull().default("manual"),
    validFrom: at("valid_from").notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    check("exchange_rates_positive", sql`rate > 0`),
    check("exchange_rates_distinct", sql`base_currency <> quote_currency`),
    uniqueIndex("exchange_rates_pair_time_key").on(
      t.baseCurrency,
      t.quoteCurrency,
      t.validFrom,
    ),
  ],
);
