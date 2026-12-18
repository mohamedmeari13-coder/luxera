/*
 * Currencies the store can show and charge. Amounts are always whole minor units (agorot, cents,
 * pence) in integers, never floating point. Adding a currency: add it here, then switch it on in the
 * admin settings and give it exchange rates or explicit prices.
 */
export const currencyCodes = ["ILS", "EUR", "GBP", "USD"] as const;
export type CurrencyCode = (typeof currencyCodes)[number];

/** Prices are entered and reported in the base currency; other currencies use set prices or rates. */
export const baseCurrency: CurrencyCode = "ILS";

export const minorUnits: Record<CurrencyCode, number> = {
  ILS: 2,
  EUR: 2,
  GBP: 2,
  USD: 2,
};

export function isCurrencyCode(
  value: string | null | undefined,
): value is CurrencyCode {
  return value != null && (currencyCodes as readonly string[]).includes(value);
}

export const CURRENCY_COOKIE = "lux_currency";
