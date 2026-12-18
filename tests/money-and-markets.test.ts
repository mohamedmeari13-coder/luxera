import { describe, expect, it } from "vitest";
import { countryCodes, euMemberStates } from "@/lib/geo/countries";
import { currencyForCountryHeader, marketForCountry } from "@/lib/geo/markets";
import { formatMoney } from "@/lib/money/format";

const visible = (text: string) =>
  text
    .replace(/[‎‏  ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

describe("formatMoney", () => {
  it("drops decimals for whole amounts and keeps them otherwise", () => {
    expect(formatMoney(125000, "ILS", "en")).toBe("₪1,250");
    expect(formatMoney(124950, "ILS", "en")).toBe("₪1,249.50");
    expect(formatMoney(5, "USD", "en")).toBe("$0.05");
  });
  it("uses the reader's conventions", () => {
    expect(visible(formatMoney(125000, "ILS", "he"))).toBe("1,250 ₪");
    expect(visible(formatMoney(125000, "EUR", "ar"))).toBe("1,250 €");
  });
  it("writes plain $ and £ in Arabic (not US$ / UK£)", () => {
    expect(visible(formatMoney(34500, "USD", "ar"))).toBe("345 $");
    expect(visible(formatMoney(27500, "GBP", "ar"))).toBe("275 £");
  });
  it("keeps Western digits in Arabic", () => {
    expect(formatMoney(125000, "ILS", "ar")).toMatch(/1,250/);
  });
  it("refuses fractions of a minor unit", () => {
    expect(() => formatMoney(12.5, "ILS", "en")).toThrow();
    expect(() => formatMoney(Number.NaN, "ILS", "en")).toThrow();
  });
});

describe("markets", () => {
  it("has every country once and all 27 EU members", () => {
    expect(new Set(countryCodes).size).toBe(countryCodes.length);
    expect(countryCodes.length).toBe(250);
    expect(euMemberStates).toHaveLength(27);
    for (const code of euMemberStates) expect(countryCodes).toContain(code);
  });
  it("puts countries in the right market", () => {
    expect(marketForCountry("IL")).toBe("IL");
    expect(marketForCountry("GB")).toBe("UK");
    expect(marketForCountry("DE")).toBe("EU");
    expect(marketForCountry("CH")).toBe("INTL");
    expect(marketForCountry("US")).toBe("INTL");
  });
  it("guesses a currency from the CDN country header, and nothing from junk", () => {
    expect(currencyForCountryHeader("IL")).toBe("ILS");
    expect(currencyForCountryHeader("fr")).toBe("EUR");
    expect(currencyForCountryHeader("GB")).toBe("GBP");
    expect(currencyForCountryHeader("JP")).toBe("USD");
    expect(currencyForCountryHeader("XX")).toBeNull();
    expect(currencyForCountryHeader("T1")).toBeNull();
    expect(currencyForCountryHeader(null)).toBeNull();
  });
});
