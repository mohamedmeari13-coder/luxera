import { sql, type SQL } from "drizzle-orm";
import { customType, jsonb, timestamp, uuid } from "drizzle-orm/pg-core";
import { locales } from "../../i18n/config";

/*
 * Conventions for every table (see docs/database.md):
 * - uuid primary keys made by Postgres; human-facing numbers (orders, returns) are separate columns.
 * - money is integer minor units next to a currency code, never floating point.
 * - statuses are text with a CHECK constraint, so adding a value is a plain migration.
 * - times are timestamptz; columns are snake_case in SQL and camelCase in code.
 */
export const id = () => uuid("id").primaryKey().defaultRandom();
export const createdAt = () =>
  timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
export const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
export const at = (name: string) => timestamp(name, { withTimezone: true });

/** Short labels in every language, e.g. an option value or a market name: { en, ar, he }. */
export type LocalizedText = { en: string; ar?: string; he?: string };
export const labels = (name = "labels") =>
  jsonb(name).$type<LocalizedText>().notNull();

/** CHECK ("column" IN ('a', 'b')). The values are constants from code, never user input. */
export function inList(column: string, values: readonly string[]): SQL {
  const list = values
    .map((value) => `'${value.replace(/'/g, "''")}'`)
    .join(", ");
  return sql.raw(`"${column}" IN (${list})`);
}

export const localeCheck = (column = "locale") => inList(column, locales);

/** Raw bytes (labels, photos). Postgres bytea, read and written as a Node Buffer. */
export const bytea = customType<{
  data: Buffer;
  driverData: Buffer | Uint8Array;
}>({
  dataType: () => "bytea",
  fromDriver: (value) => Buffer.from(value),
});

export const environments = ["test", "live"] as const;
export type ProviderEnvironment = (typeof environments)[number];
