import "server-only";
import { asc, eq } from "drizzle-orm";
import { cache } from "react";
import { getDb } from "@/db";
import type { Database } from "@/db/connect";
import { currencies } from "@/db/schema";
import { baseCurrency, isCurrencyCode, type CurrencyCode } from "./currencies";

/** Currencies switched on in the panel (the base currency always is), in the panel's order. */
export async function activeCurrencies(db: Database): Promise<CurrencyCode[]> {
  const rows = await db
    .select({ code: currencies.code })
    .from(currencies)
    .where(eq(currencies.isActive, true))
    .orderBy(asc(currencies.sort));
  const codes = rows.map((row) => row.code).filter(isCurrencyCode);
  return codes.includes(baseCurrency) ? codes : [baseCurrency, ...codes];
}

/** The same, once per request. */
export const getActiveCurrencies = cache(async () =>
  activeCurrencies(await getDb()),
);
