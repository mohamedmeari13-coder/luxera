import { and, asc, desc, eq } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { auditStaff } from "@/lib/audit";
import { exchangeRateFor } from "@/lib/catalog/rates";
import {
  baseCurrency,
  isCurrencyCode,
  type CurrencyCode,
} from "@/lib/money/currencies";
import {
  RATES_FEED_KEY,
  feedSetting,
  fetchBankOfIsrael,
  noteFetch,
} from "@/lib/money/rates-feed";
import type { Fetcher } from "@/lib/payments/http";
import { writeSetting } from "@/lib/tax/settings";

/*
 * Currencies and exchange rates in the panel. A rate is written the way banks quote it, shekels for
 * one unit ("1 USD = 3.379 ILS"), and kept as 1 ILS = x so the rest of the store reads it as before.
 * Each rate is a new row with its source and time; none is ever edited.
 */

export class CurrencyRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CurrencyRefused";
  }
}

export const roundingNames: Record<(typeof s.roundingRules)[number], string> = {
  none: "Exact (to the cent)",
  whole: "Whole amounts (1,249)",
  ninety: "Ending in .90 (1,249.90)",
  ninety_nine: "Ending in .99 (1,249.99)",
};

export async function currencyOverview(db: Database) {
  const [rows, history, feed] = await Promise.all([
    db.select().from(s.currencies).orderBy(asc(s.currencies.sort)),
    db
      .select()
      .from(s.exchangeRates)
      .where(eq(s.exchangeRates.baseCurrency, baseCurrency))
      .orderBy(desc(s.exchangeRates.validFrom))
      .limit(60),
    feedSetting(db),
  ]);
  const now = Date.now();
  const currencies = rows.map((row) => {
    const own = history.filter((rate) => rate.quoteCurrency === row.code);
    return {
      ...row,
      /** The rate in use: the latest that has started (as checkout reads it). */
      current: own.find((rate) => rate.validFrom.getTime() <= now) ?? null,
      history: own.slice(0, 8),
    };
  });
  return { currencies, feed };
}

export async function saveCurrency(
  db: Database,
  code: string,
  input: { isActive: boolean; rounding: string },
  actorUserId: string,
): Promise<void> {
  if (!isCurrencyCode(code)) throw new CurrencyRefused("Unknown currency.");
  if (!(s.roundingRules as readonly string[]).includes(input.rounding))
    throw new CurrencyRefused("Choose how converted prices are rounded.");
  if (code === baseCurrency && !input.isActive)
    throw new CurrencyRefused(
      `${baseCurrency} is the store's base currency: prices are set and reported in it, so it stays on.`,
    );
  const [before] = await db
    .select()
    .from(s.currencies)
    .where(eq(s.currencies.code, code));
  await db
    .update(s.currencies)
    .set({
      isActive: input.isActive,
      rounding: input.rounding as (typeof s.roundingRules)[number],
      updatedAt: new Date(),
    })
    .where(eq(s.currencies.code, code));
  await auditStaff(db, {
    action: "currency.changed",
    actorUserId,
    entityType: "currency",
    entityId: code,
    before: before
      ? { isActive: before.isActive, rounding: before.rounding }
      : undefined,
    after: input,
  });
}

/** "3.379" shekels for one unit → the stored rate. At most 6 decimals; a big jump must be confirmed. */
export async function addManualRate(
  db: Database,
  quote: string,
  perUnitText: string,
  confirmed: boolean,
  actorUserId: string,
): Promise<number> {
  if (!isCurrencyCode(quote) || quote === baseCurrency)
    throw new CurrencyRefused(
      "Choose a currency other than the base currency.",
    );
  const clean = perUnitText.replace(/[\s,]/g, "");
  if (!/^\d{1,5}(\.\d{1,6})?$/.test(clean) || Number(clean) <= 0)
    throw new CurrencyRefused(
      `Write how many ${baseCurrency} one ${quote} is worth, such as 3.379.`,
    );
  const perUnit = Number(clean);
  const rate = 1 / perUnit;
  const current = await exchangeRateFor(db, quote);
  if (current && !confirmed) {
    const change = Math.abs(rate / current.rate - 1);
    if (change > 0.15)
      throw new CurrencyRefused(
        `That is ${Math.round(change * 100)}% away from the current rate (1 ${quote} = ${(1 / current.rate).toFixed(4)} ${baseCurrency}). Tick "The rate is right" if it is.`,
      );
  }
  await db.insert(s.exchangeRates).values({
    baseCurrency,
    quoteCurrency: quote,
    rate: rate.toFixed(10),
    source: "manual",
  });
  await auditStaff(db, {
    action: "exchange_rate.added",
    actorUserId,
    entityType: "currency",
    entityId: quote,
    after: { perUnit, source: "manual" },
  });
  return perUnit;
}

export async function setRatesFeed(
  db: Database,
  auto: boolean,
  actorUserId: string,
): Promise<void> {
  const setting = await feedSetting(db);
  await writeSetting(db, RATES_FEED_KEY, { ...setting, auto }, actorUserId);
  await auditStaff(db, {
    action: auto ? "rates_feed.on" : "rates_feed.off",
    actorUserId,
    entityType: "setting",
    entityId: RATES_FEED_KEY,
    after: { auto },
  });
}

/** "Fetch now": the Bank of Israel's latest representative rates. */
export async function fetchRatesNow(
  db: Database,
  actorUserId: string,
  fetcher?: Fetcher,
): Promise<string> {
  const setting = await feedSetting(db);
  let result: string;
  try {
    const { added, rates } = await fetchBankOfIsrael(db, fetcher);
    const day = rates[0]
      ? new Intl.DateTimeFormat("en-GB", {
          dateStyle: "medium",
          timeZone: "Asia/Jerusalem",
        }).format(rates[0].validFrom)
      : "";
    result = added
      ? `Added ${added} rate${added === 1 ? "" : "s"} from the Bank of Israel (${day}).`
      : `The Bank of Israel has nothing newer than the rates already here (${day}).`;
  } catch (error) {
    result = `${(error as Error).message}. Nothing was changed.`;
    await noteFetch(db, setting, `failed: ${(error as Error).message}`);
    throw new CurrencyRefused(result);
  }
  await noteFetch(db, setting, result);
  await auditStaff(db, {
    action: "exchange_rate.fetched",
    actorUserId,
    entityType: "setting",
    entityId: RATES_FEED_KEY,
    after: { result },
  });
  return result;
}

/** Latest rate per currency, as "1 USD = 3.3790 ILS", for other pages. */
export async function ratesInWords(
  db: Database,
): Promise<Partial<Record<CurrencyCode, string>>> {
  const out: Partial<Record<CurrencyCode, string>> = {};
  const rows = await db
    .select({ code: s.currencies.code })
    .from(s.currencies)
    .where(and(eq(s.currencies.isBase, false)));
  for (const { code } of rows) {
    if (!isCurrencyCode(code)) continue;
    const rate = await exchangeRateFor(db, code);
    if (rate)
      out[code] = `1 ${code} = ${(1 / rate.rate).toFixed(4)} ${baseCurrency}`;
  }
  return out;
}
