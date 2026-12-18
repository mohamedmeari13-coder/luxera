import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";

/*
 * The business behind the store, as it appears on tax documents and customs papers, and whether tax
 * documents are issued. Stored in system_settings; never secrets (keys stay in the server settings).
 */

export const BUSINESS_KEY = "tax.business";
export const INVOICING_KEY = "tax.invoicing";

const optional = (pattern: RegExp, message: string) =>
  z
    .string()
    .trim()
    .toUpperCase()
    .transform((value) => value.replace(/\s+/g, ""))
    .refine((value) => value === "" || pattern.test(value), message);

export const businessSchema = z.object({
  legalName: z
    .string()
    .trim()
    .min(2, "Give the business's registered name")
    .max(120),
  /** Israel: the dealer or company number (ע.מ. / ח.פ.). */
  taxId: z
    .string()
    .trim()
    .regex(
      /^[0-9A-Za-z-]{5,20}$/,
      "Give the tax number: 5 to 20 letters and digits",
    ),
  line1: z.string().trim().min(2, "Give the street address").max(120),
  city: z.string().trim().min(1, "Give the city").max(80),
  postalCode: z.string().trim().max(20),
  countryCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/, "Choose a country"),
  /** A VAT-registered dealer issues tax invoices; an exempt dealer issues receipts and charges no VAT. */
  vatRegistered: z.boolean(),
  /** EU Import One-Stop Shop number: "IM" and 10 digits. */
  iossNumber: optional(/^IM\d{10}$/, "An IOSS number is IM and 10 digits"),
  /** UK VAT number: GB and 9 (or 12) digits. */
  ukVatNumber: optional(
    /^GB(\d{9}|\d{12})$/,
    "A UK VAT number is GB and 9 digits",
  ),
});

export type BusinessDetails = z.infer<typeof businessSchema>;

const invoicingSchema = z.object({
  enabled: z.boolean(),
  /** When it was switched on: only orders paid from then on get a document automatically. */
  since: z.string().nullable(),
});
export type InvoicingSetting = z.infer<typeof invoicingSchema>;

export async function taxSettings(db: Database): Promise<{
  business: BusinessDetails | null;
  invoicing: InvoicingSetting;
}> {
  const rows = await db
    .select({ key: s.systemSettings.key, value: s.systemSettings.value })
    .from(s.systemSettings)
    .where(inArray(s.systemSettings.key, [BUSINESS_KEY, INVOICING_KEY]));
  const value = (key: string) => rows.find((row) => row.key === key)?.value;
  const business = businessSchema.safeParse(value(BUSINESS_KEY));
  const invoicing = invoicingSchema.safeParse(value(INVOICING_KEY));
  return {
    business: business.success ? business.data : null,
    invoicing: invoicing.success
      ? invoicing.data
      : { enabled: false, since: null },
  };
}

export async function writeSetting(
  db: Database,
  key: string,
  value: unknown,
  userId: string | null,
): Promise<void> {
  await db
    .insert(s.systemSettings)
    .values({ key, value, updatedByUserId: userId })
    .onConflictDoUpdate({
      target: s.systemSettings.key,
      set: { value, updatedByUserId: userId, updatedAt: new Date() },
    });
}

/** The country the store sells from: its business address, else its sending address, else Israel. */
export async function storeCountry(db: Database): Promise<string> {
  const rows = await db
    .select({ key: s.systemSettings.key, value: s.systemSettings.value })
    .from(s.systemSettings)
    .where(inArray(s.systemSettings.key, [BUSINESS_KEY, "shipping.origin"]));
  for (const key of [BUSINESS_KEY, "shipping.origin"]) {
    const code = (
      rows.find((row) => row.key === key)?.value as
        { countryCode?: unknown } | undefined
    )?.countryCode;
    if (typeof code === "string" && /^[A-Z]{2}$/.test(code)) return code;
  }
  return "IL";
}

/** Whether a market's shelf prices include tax. */
export async function marketOf(
  db: Database,
  country: string,
): Promise<{ market: string; pricesIncludeTax: boolean } | null> {
  const [row] = await db
    .select({
      market: s.countries.marketCode,
      pricesIncludeTax: s.markets.pricesIncludeTax,
    })
    .from(s.countries)
    .innerJoin(s.markets, eq(s.markets.code, s.countries.marketCode))
    .where(eq(s.countries.code, country));
  return row ?? null;
}
