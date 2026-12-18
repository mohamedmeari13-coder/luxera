import { eq, inArray } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { exchangeRateFor } from "@/lib/catalog/rates";
import {
  baseCurrency,
  currencyCodes,
  minorUnits,
  type CurrencyCode,
} from "@/lib/money/currencies";
import {
  computeTax,
  storeDay,
  type TaxOutcome,
  type TaxRuleRow,
} from "./engine";
import { marketOf } from "./settings";

/** The rules that are switched on, for checkout. */
export async function activeTaxRules(db: Database): Promise<TaxRuleRow[]> {
  const rows = await db
    .select()
    .from(s.taxRules)
    .where(eq(s.taxRules.isActive, true));
  return rows.map((row) => ({
    id: row.id,
    countryCode: row.countryCode,
    marketCode: row.marketCode,
    region: row.region,
    taxClass: row.taxClass,
    rateBps: row.rateBps,
    name: row.name,
    scheme: row.scheme,
    appliesToShipping: row.appliesToShipping,
    isActive: row.isActive,
    validFrom: row.validFrom,
    validTo: row.validTo,
  }));
}

/**
 * Converts between the store's currencies through the base currency, with the owner's latest
 * rates (1 base = rate × quote). Null when a rate is missing: nothing is guessed.
 */
export async function converter(
  db: Database,
): Promise<
  (amountMinor: number, from: CurrencyCode, to: CurrencyCode) => number | null
> {
  const rates = new Map<CurrencyCode, number>();
  for (const code of currencyCodes) {
    if (code === baseCurrency) continue;
    const rate = await exchangeRateFor(db, code);
    if (rate) rates.set(code, rate.rate);
  }
  const perBase = (code: CurrencyCode) =>
    code === baseCurrency ? 1 : (rates.get(code) ?? null);
  return (amountMinor, from, to) => {
    if (from === to) return amountMinor;
    const a = perBase(from);
    const b = perBase(to);
    if (a === null || b === null) return null;
    const major = amountMinor / 10 ** minorUnits[from];
    return Math.round((major / a) * b * 10 ** minorUnits[to]);
  };
}

export type TaxableLine = {
  variantId: string;
  amountMinor: number;
};

/**
 * Tax for lines delivered to a country, from the rules switched on today. Lines are keyed by
 * variant; each piece's tax class comes from its product.
 */
export async function taxFor(
  db: Database,
  input: {
    country: string;
    currency: CurrencyCode;
    lines: TaxableLine[];
    shippingMinor: number;
    now?: Date;
  },
): Promise<TaxOutcome> {
  const [destination, rules, convert, classes] = await Promise.all([
    marketOf(db, input.country),
    activeTaxRules(db),
    converter(db),
    input.lines.length
      ? db
          .select({
            variantId: s.productVariants.id,
            taxClass: s.products.taxClass,
          })
          .from(s.productVariants)
          .innerJoin(s.products, eq(s.products.id, s.productVariants.productId))
          .where(
            inArray(
              s.productVariants.id,
              input.lines.map((line) => line.variantId),
            ),
          )
      : Promise.resolve([]),
  ]);
  const classOf = new Map(classes.map((row) => [row.variantId, row.taxClass]));
  return computeTax({
    country: input.country,
    market: destination?.market ?? "INTL",
    pricesIncludeTax: destination?.pricesIncludeTax ?? true,
    currency: input.currency,
    lines: input.lines.map((line) => ({
      key: line.variantId,
      amountMinor: line.amountMinor,
      taxClass: classOf.get(line.variantId) ?? "standard",
    })),
    shippingMinor: input.shippingMinor,
    rules,
    today: storeDay(input.now ?? new Date()),
    convert: (amount, to) => convert(amount, input.currency, to),
  });
}
