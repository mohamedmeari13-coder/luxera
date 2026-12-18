import { baseCurrency, minorUnits, type CurrencyCode } from "./currencies";

/*
 * Which price a visitor sees. In order:
 *   1. the price the owner set in the visitor's currency;
 *   2. otherwise the base-currency price converted with the latest exchange rate the owner entered,
 *      rounded by that currency's rule;
 *   3. otherwise the base-currency price as it is, in ILS (never an invented conversion).
 * A sale counts only inside its window. Pure functions: no database, no clock of their own.
 */

export type RoundingRule = "none" | "whole" | "ninety" | "ninety_nine";

export type PriceRow = {
  currencyCode: string;
  priceMinor: number;
  salePriceMinor: number | null;
  saleStartsAt: Date | null;
  saleEndsAt: Date | null;
};

export type ExchangeRate = {
  quote: CurrencyCode;
  rate: number;
  rounding: RoundingRule;
};

export type ShelfPrice = {
  currency: CurrencyCode;
  amountMinor: number;
  saleMinor: number | null;
  /** True when converted from the base price with an exchange rate. */
  converted: boolean;
};

export function saleIsOn(
  row: Pick<
    PriceRow,
    "salePriceMinor" | "saleStartsAt" | "saleEndsAt" | "priceMinor"
  >,
  now: Date,
): boolean {
  if (row.salePriceMinor == null || row.salePriceMinor >= row.priceMinor)
    return false;
  if (row.saleStartsAt && row.saleStartsAt > now) return false;
  if (row.saleEndsAt && row.saleEndsAt <= now) return false;
  return true;
}

/** Converts minor units between currencies and applies the target's rounding rule. */
export function convertMinor(
  amountMinor: number,
  from: CurrencyCode,
  to: CurrencyCode,
  rate: number,
  rounding: RoundingRule,
): number {
  if (!(rate > 0) || !Number.isFinite(rate))
    throw new Error("An exchange rate must be a positive number");
  const exact =
    (amountMinor / 10 ** minorUnits[from]) * rate * 10 ** minorUnits[to];
  const unit = 10 ** minorUnits[to];
  switch (rounding) {
    case "none":
      return Math.max(1, Math.round(exact));
    case "whole":
      return Math.max(unit, Math.round(exact / unit) * unit);
    case "ninety":
    case "ninety_nine": {
      const ending = rounding === "ninety" ? unit * 0.9 : unit * 0.99;
      let value = Math.floor(exact / unit) * unit + ending;
      if (value < exact - 1e-9) value += unit;
      return Math.round(value);
    }
  }
}

export function resolveShelfPrice(
  rows: PriceRow[],
  display: CurrencyCode,
  rate: ExchangeRate | null,
  now: Date,
): ShelfPrice | null {
  const own = rows.find((row) => row.currencyCode === display);
  if (own) {
    return {
      currency: display,
      amountMinor: own.priceMinor,
      saleMinor: saleIsOn(own, now) ? own.salePriceMinor : null,
      converted: false,
    };
  }
  const base = rows.find((row) => row.currencyCode === baseCurrency);
  if (!base) return null;
  const baseSale = saleIsOn(base, now) ? base.salePriceMinor : null;
  if (display !== baseCurrency && rate && rate.quote === display) {
    const amountMinor = convertMinor(
      base.priceMinor,
      baseCurrency,
      display,
      rate.rate,
      rate.rounding,
    );
    const saleMinor =
      baseSale == null
        ? null
        : convertMinor(
            baseSale,
            baseCurrency,
            display,
            rate.rate,
            rate.rounding,
          );
    return {
      currency: display,
      amountMinor,
      saleMinor:
        saleMinor != null && saleMinor < amountMinor ? saleMinor : null,
      converted: true,
    };
  }
  return {
    currency: baseCurrency,
    amountMinor: base.priceMinor,
    saleMinor: baseSale,
    converted: false,
  };
}

/** What a shopper pays now: the sale price when one is on, else the price. */
export function payableMinor(price: ShelfPrice): number {
  return price.saleMinor ?? price.amountMinor;
}
