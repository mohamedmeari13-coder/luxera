import "server-only";
import { and, desc, eq, lte, sql } from "drizzle-orm";
import { cache } from "react";
import { getDb } from "@/db";
import type { Database } from "@/db/connect";
import { currencies, exchangeRates } from "@/db/schema";
import { baseCurrency, type CurrencyCode } from "@/lib/money/currencies";
import type { ExchangeRate, RoundingRule } from "@/lib/money/pricing";

/** The latest rate the owner entered from the base currency to `quote`, or none. */
export async function exchangeRateFor(
  db: Database,
  quote: CurrencyCode,
): Promise<ExchangeRate | null> {
  if (quote === baseCurrency) return null;
  const [row] = await db
    .select({ rate: exchangeRates.rate, rounding: currencies.rounding })
    .from(exchangeRates)
    .innerJoin(currencies, eq(currencies.code, exchangeRates.quoteCurrency))
    .where(
      and(
        eq(exchangeRates.baseCurrency, baseCurrency),
        eq(exchangeRates.quoteCurrency, quote),
        lte(exchangeRates.validFrom, sql`now()`),
      ),
    )
    .orderBy(desc(exchangeRates.validFrom))
    .limit(1);
  if (!row) return null;
  const rate = Number(row.rate);
  return rate > 0
    ? { quote, rate, rounding: row.rounding as RoundingRule }
    : null;
}

/** The same, looked up once per request. */
export const getExchangeRate = cache(
  async (quote: CurrencyCode): Promise<ExchangeRate | null> =>
    exchangeRateFor(await getDb(), quote),
);
