import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import type { Fetcher } from "@/lib/payments/http";
import { baseCurrency, currencyCodes, type CurrencyCode } from "./currencies";

/*
 * Exchange rates from the Bank of Israel: its representative rates (שער יציג), published once each
 * business day as shekels per unit of a foreign currency, at a public address that needs no key:
 *   GET https://boi.org.il/PublicApi/GetExchangeRates
 *   { exchangeRates: [{ key: "USD", currentExchangeRate: 3.379, unit: 1, lastUpdate: "…Z" }, …] }
 * (format checked on 2026-12-17). The store keeps "1 ILS = x quote", so a rate is unit / value.
 * Each fetched rate is a new row with its source and time; fetching twice adds nothing.
 * The owner chooses whether rates are fetched; until then rates are only those entered by hand.
 */

export const BOI_URL = "https://boi.org.il/PublicApi/GetExchangeRates";
export const RATES_FEED_KEY = "rates.feed";
export const BOI_SOURCE = "Bank of Israel";

const reply = z.object({
  exchangeRates: z.array(
    z.object({
      key: z.string(),
      currentExchangeRate: z.number().positive(),
      unit: z.number().positive(),
      lastUpdate: z.string(),
    }),
  ),
});

export type FetchedRate = {
  quote: CurrencyCode;
  /** 1 base = rate × quote. */
  rate: number;
  /** Shekels per one unit, as the bank publishes it. */
  perUnit: number;
  validFrom: Date;
};

/** The bank's answer, for the store's currencies only. Anything unexpected is refused. */
export function parseBankOfIsrael(json: unknown): FetchedRate[] {
  const parsed = reply.safeParse(json);
  if (!parsed.success)
    throw new Error("The Bank of Israel's answer was not understood");
  const out: FetchedRate[] = [];
  for (const entry of parsed.data.exchangeRates) {
    const quote = currencyCodes.find(
      (code) => code === entry.key && code !== baseCurrency,
    );
    if (!quote) continue;
    const validFrom = new Date(entry.lastUpdate);
    if (Number.isNaN(validFrom.getTime())) continue;
    const perUnit = entry.currentExchangeRate / entry.unit;
    out.push({ quote, rate: 1 / perUnit, perUnit, validFrom });
  }
  return out;
}

const settingSchema = z.object({
  auto: z.boolean(),
  lastFetchedAt: z.string().nullable().optional(),
  lastResult: z.string().nullable().optional(),
});
export type FeedSetting = z.infer<typeof settingSchema>;

export async function feedSetting(db: Database): Promise<FeedSetting> {
  const [row] = await db
    .select({ value: s.systemSettings.value })
    .from(s.systemSettings)
    .where(eq(s.systemSettings.key, RATES_FEED_KEY));
  const parsed = settingSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : { auto: false };
}

async function noteFetch(
  db: Database,
  setting: FeedSetting,
  result: string,
): Promise<void> {
  const value = {
    ...setting,
    lastFetchedAt: new Date().toISOString(),
    lastResult: result,
  };
  await db
    .insert(s.systemSettings)
    .values({ key: RATES_FEED_KEY, value })
    .onConflictDoUpdate({
      target: s.systemSettings.key,
      set: { value, updatedAt: new Date() },
    });
}

/** Asks the bank and stores what is new. Returns how many rates were added and the bank's date. */
export async function fetchBankOfIsrael(
  db: Database,
  fetcher: Fetcher = (url, init) => fetch(url, init),
): Promise<{ added: number; rates: FetchedRate[] }> {
  let response: Response;
  try {
    response = await fetcher(BOI_URL, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error("The Bank of Israel could not be reached");
  }
  if (!response.ok)
    throw new Error(`The Bank of Israel answered ${response.status}`);
  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw new Error("The Bank of Israel's answer was not understood");
  }
  const rates = parseBankOfIsrael(json);
  if (rates.length === 0)
    throw new Error(
      "The Bank of Israel's answer had none of the store's currencies",
    );
  let added = 0;
  for (const rate of rates) {
    const inserted = await db
      .insert(s.exchangeRates)
      .values({
        baseCurrency,
        quoteCurrency: rate.quote,
        rate: rate.rate.toFixed(10),
        source: BOI_SOURCE,
        validFrom: rate.validFrom,
      })
      .onConflictDoNothing()
      .returning({ id: s.exchangeRates.id });
    added += inserted.length;
  }
  return { added, rates };
}

const EVERY = 3 * 60 * 60 * 1000;

/** For the background job: fetches at most every three hours, and only when the owner chose to. */
export async function fetchRatesIfDue(
  db: Database,
  fetcher?: Fetcher,
  now = new Date(),
): Promise<string> {
  const setting = await feedSetting(db);
  if (!setting.auto) return "not fetched automatically";
  const last = setting.lastFetchedAt ? Date.parse(setting.lastFetchedAt) : 0;
  if (now.getTime() - last < EVERY) return "fetched recently";
  try {
    const { added } = await fetchBankOfIsrael(db, fetcher);
    const result = added
      ? `${added} new from the Bank of Israel`
      : "no new rates";
    await noteFetch(db, setting, result);
    return result;
  } catch (error) {
    const result = `failed: ${(error as Error).message}`;
    await noteFetch(db, setting, result);
    return result;
  }
}

export { noteFetch };
