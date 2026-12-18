import { describe, expect, it } from "vitest";
import {
  convertMinor,
  payableMinor,
  resolveShelfPrice,
  saleIsOn,
  type PriceRow,
} from "@/lib/money/pricing";

const now = new Date("2026-12-11T12:00:00Z");
const row = (
  currencyCode: string,
  priceMinor: number,
  extra: Partial<PriceRow> = {},
): PriceRow => ({
  currencyCode,
  priceMinor,
  salePriceMinor: null,
  saleStartsAt: null,
  saleEndsAt: null,
  ...extra,
});

describe("sale windows", () => {
  it("counts a sale with no dates", () => {
    expect(saleIsOn(row("ILS", 1000, { salePriceMinor: 800 }), now)).toBe(true);
  });
  it("ignores a sale that has not started or has ended", () => {
    expect(
      saleIsOn(
        row("ILS", 1000, {
          salePriceMinor: 800,
          saleStartsAt: new Date("2026-12-12"),
        }),
        now,
      ),
    ).toBe(false);
    expect(
      saleIsOn(
        row("ILS", 1000, {
          salePriceMinor: 800,
          saleEndsAt: new Date("2026-12-11T12:00:00Z"),
        }),
        now,
      ),
    ).toBe(false);
  });
  it("ignores a sale price that is not lower", () => {
    expect(saleIsOn(row("ILS", 1000, { salePriceMinor: 1000 }), now)).toBe(
      false,
    );
  });
});

describe("conversion and rounding", () => {
  // 1 ILS = 0.2563 EUR, so ₪1,249.00 = €320.12...
  it("rounds to whole units", () => {
    expect(convertMinor(124900, "ILS", "EUR", 0.2563, "whole")).toBe(32000);
  });
  it("ends in .90 or .99, always upward", () => {
    expect(convertMinor(124900, "ILS", "EUR", 0.2563, "ninety")).toBe(32090);
    expect(convertMinor(124900, "ILS", "EUR", 0.2563, "ninety_nine")).toBe(
      32099,
    );
    // €320.95 already passed .90, so it goes to €321.90
    expect(convertMinor(100000, "ILS", "EUR", 0.32095, "ninety")).toBe(32190);
  });
  it("keeps cents with no rounding rule", () => {
    expect(convertMinor(124900, "ILS", "EUR", 0.2563, "none")).toBe(32012);
  });
  it("refuses a nonsense rate", () => {
    expect(() => convertMinor(1000, "ILS", "EUR", 0, "whole")).toThrow();
    expect(() =>
      convertMinor(1000, "ILS", "EUR", Number.NaN, "whole"),
    ).toThrow();
  });
});

describe("the price a visitor sees", () => {
  const rows = [
    row("ILS", 68000, { salePriceMinor: 54400 }),
    row("EUR", 17500, { salePriceMinor: 14000 }),
  ];

  it("uses the price set in the visitor's currency", () => {
    expect(resolveShelfPrice(rows, "EUR", null, now)).toEqual({
      currency: "EUR",
      amountMinor: 17500,
      saleMinor: 14000,
      converted: false,
    });
  });

  it("converts the base price when only a rate exists", () => {
    const price = resolveShelfPrice(
      rows,
      "USD",
      { quote: "USD", rate: 0.2778, rounding: "whole" },
      now,
    );
    expect(price).toEqual({
      currency: "USD",
      amountMinor: 18900,
      saleMinor: 15100,
      converted: true,
    });
  });

  it("shows shekels rather than invent a conversion", () => {
    expect(resolveShelfPrice(rows, "GBP", null, now)).toEqual({
      currency: "ILS",
      amountMinor: 68000,
      saleMinor: 54400,
      converted: false,
    });
  });

  it("never uses a rate for another currency", () => {
    expect(
      resolveShelfPrice(
        rows,
        "GBP",
        { quote: "USD", rate: 0.27, rounding: "whole" },
        now,
      )?.currency,
    ).toBe("ILS");
  });

  it("drops a sale that rounding would cancel", () => {
    const close = [row("ILS", 10000, { salePriceMinor: 9990 })];
    expect(
      resolveShelfPrice(
        close,
        "EUR",
        { quote: "EUR", rate: 0.25, rounding: "whole" },
        now,
      )?.saleMinor,
    ).toBeNull();
  });

  it("has no price without a base price", () => {
    expect(resolveShelfPrice([row("EUR", 100)], "USD", null, now)).toBeNull();
  });

  it("charges the sale price while it is on", () => {
    expect(
      payableMinor({
        currency: "ILS",
        amountMinor: 68000,
        saleMinor: 54400,
        converted: false,
      }),
    ).toBe(54400);
  });
});
