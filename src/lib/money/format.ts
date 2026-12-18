import { intlLocale, type Locale } from "@/i18n/config";
import { minorUnits, type CurrencyCode } from "./currencies";

// Building a formatter costs far more than using one, and a listing shows dozens of prices.
const formatters = new Map<string, Intl.NumberFormat>();

function formatter(
  locale: Locale,
  currency: CurrencyCode,
  showFraction: boolean,
): Intl.NumberFormat {
  const key = `${locale}:${currency}:${showFraction}`;
  let cached = formatters.get(key);
  if (!cached) {
    const digits = minorUnits[currency];
    cached = new Intl.NumberFormat(intlLocale[locale], {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol",
      minimumFractionDigits: showFraction ? digits : 0,
      maximumFractionDigits: digits,
    });
    formatters.set(key, cached);
  }
  return cached;
}

/*
 * One symbol per currency in every language. Arabic CLDR data writes "US$" and "UK£", which also
 * reorder badly inside right-to-left text ("$US"); the store sells in four currencies only, so the
 * plain symbols are unambiguous.
 */
const symbols: Record<CurrencyCode, string> = {
  ILS: "₪",
  EUR: "€",
  GBP: "£",
  USD: "$",
};

/**
 * 125000 (ILS) → "₪1,250" in English, "‏1,250 ₪" in Hebrew. Whole amounts drop the decimals, as luxury
 * price tags do; 124950 → "₪1,249.50".
 */
export function formatMoney(
  amountMinor: number,
  currency: CurrencyCode,
  locale: Locale,
): string {
  if (!Number.isSafeInteger(amountMinor))
    throw new Error("Money amounts must be whole minor units");
  const factor = 10 ** minorUnits[currency];
  return formatter(locale, currency, amountMinor % factor !== 0)
    .formatToParts(amountMinor / factor)
    .map((part) => (part.type === "currency" ? symbols[currency] : part.value))
    .join("");
}

/** The currency's name in the reader's language: "Israeli New Shekel", "شيكل إسرائيلي جديد", "שקל חדש". */
export function currencyName(currency: CurrencyCode, locale: Locale): string {
  return (
    new Intl.DisplayNames([intlLocale[locale]], { type: "currency" }).of(
      currency,
    ) ?? currency
  );
}

/** The symbol alone, for compact selectors: "₪", "€", "£", "$". */
export function currencySymbol(currency: CurrencyCode): string {
  return symbols[currency];
}
