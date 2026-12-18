import { euMemberStates, isCountryCode, type CountryCode } from "./countries";
import type { CurrencyCode } from "@/lib/money/currencies";

/*
 * Markets group countries that share a currency, tax approach and price list. The database holds the
 * live configuration (which markets are open, which countries ship); this file is the starting
 * layout used by the seed and the fallback when a request arrives before any preference exists.
 */
export const marketCodes = ["IL", "EU", "UK", "INTL"] as const;
export type MarketCode = (typeof marketCodes)[number];

export const marketDefaults: Record<
  MarketCode,
  { currency: CurrencyCode; locale: "he" | "en" }
> = {
  IL: { currency: "ILS", locale: "he" },
  EU: { currency: "EUR", locale: "en" },
  UK: { currency: "GBP", locale: "en" },
  INTL: { currency: "USD", locale: "en" },
};

export function marketForCountry(country: CountryCode): MarketCode {
  if (country === "IL") return "IL";
  if (
    country === "GB" ||
    country === "IM" ||
    country === "JE" ||
    country === "GG"
  )
    return "UK";
  if (euMemberStates.includes(country)) return "EU";
  return "INTL";
}

/**
 * A first guess at the visitor's currency from the country their CDN reports (Cloudflare's
 * CF-IPCountry header). A remembered choice always wins over this.
 */
export function currencyForCountryHeader(
  header: string | null,
): CurrencyCode | null {
  const code = header?.trim().toUpperCase();
  if (!isCountryCode(code)) return null;
  return marketDefaults[marketForCountry(code)].currency;
}
