import type { LocalizedText } from "@/db/schema/_shared";
import type { taxClasses, taxSchemes } from "@/db/schema";
import type { CurrencyCode } from "@/lib/money/currencies";

/*
 * Works out the tax in a bag or an order from the owner's tax rules. Pure: no database, no clock.
 *
 * - A rule applies when it is switched on, valid on the day, for the piece's tax class, and for the
 *   delivery country (a country rule wins over a rule for the whole market). Rules for one region of
 *   a country are not used by checkout.
 * - Shelf prices either include tax (Israel, EU, UK: the tax is part of the price shown and is only
 *   worked out) or not (the tax is added at checkout). Which one is the destination market's setting.
 * - Delivery is taxed at the rate of the main piece (the line worth most), when that rule says
 *   delivery is taxed.
 * - Low-value import schemes (EU IOSS up to EUR 150, UK up to GBP 135, both on the goods' value
 *   before tax and delivery) are used only when the order is within the limit; above it, or when the
 *   value cannot be converted with the owner's rates, no tax is collected and customs charges it on
 *   arrival instead.
 * Rounding: each line half up to the minor unit.
 */

export type TaxClass = (typeof taxClasses)[number];
export type TaxScheme = (typeof taxSchemes)[number];

export type TaxRuleRow = {
  id: string;
  countryCode: string | null;
  marketCode: string | null;
  region: string | null;
  taxClass: TaxClass;
  rateBps: number;
  name: LocalizedText;
  scheme: TaxScheme;
  appliesToShipping: boolean;
  isActive: boolean;
  /** YYYY-MM-DD */
  validFrom: string;
  validTo: string | null;
};

/** The schemes with a value limit, checked on the goods' value before tax and delivery. */
export const schemeLimits: Partial<
  Record<TaxScheme, { currency: CurrencyCode; maxMinor: number }>
> = {
  eu_ioss: { currency: "EUR", maxMinor: 15000 },
  uk_low_value: { currency: "GBP", maxMinor: 13500 },
};

export type TaxLineInput = {
  key: string;
  /** What the customer pays for the line (unit price × quantity), in the order's currency. */
  amountMinor: number;
  taxClass: TaxClass;
};

export type TaxInput = {
  country: string;
  market: string;
  pricesIncludeTax: boolean;
  currency: CurrencyCode;
  lines: TaxLineInput[];
  shippingMinor: number;
  rules: TaxRuleRow[];
  /** YYYY-MM-DD, the store's own day (Israel). */
  today: string;
  /** An amount in the order's currency in another currency, with the owner's rates; null without a rate. */
  convert: (amountMinor: number, to: CurrencyCode) => number | null;
};

export type TaxPart = {
  ruleId: string;
  rateBps: number;
  amountMinor: number;
  scheme: TaxScheme;
  name: LocalizedText;
  countryCode: string | null;
};

export type TaxOutcome = {
  pricesIncludeTax: boolean;
  lines: Array<{
    key: string;
    rateBps: number;
    taxMinor: number;
    ruleId: string | null;
  }>;
  shipping: { rateBps: number; taxMinor: number; ruleId: string | null };
  /** All the tax in the order, included or added. */
  taxMinor: number;
  /** Tax added on top of the prices shown: 0 when prices include it. */
  addedMinor: number;
  /** Per rule, for the order and the tax report. */
  breakdown: TaxPart[];
  /** A low-value scheme that was not used because of its limit. */
  overLimit: {
    scheme: TaxScheme;
    currency: CurrencyCode;
    maxMinor: number;
  } | null;
};

const inWindow = (rule: TaxRuleRow, today: string) =>
  rule.validFrom <= today && (rule.validTo === null || today < rule.validTo);

/** The rule for one tax class and destination, or none. */
export function ruleFor(
  rules: TaxRuleRow[],
  where: { country: string; market: string; taxClass: TaxClass; today: string },
): TaxRuleRow | null {
  const usable = rules.filter(
    (rule) =>
      rule.isActive &&
      rule.region === null &&
      rule.taxClass === where.taxClass &&
      inWindow(rule, where.today),
  );
  const latest = (list: TaxRuleRow[]) =>
    list.sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0] ?? null;
  return (
    latest(usable.filter((rule) => rule.countryCode === where.country)) ??
    latest(
      usable.filter(
        (rule) => rule.countryCode === null && rule.marketCode === where.market,
      ),
    )
  );
}

/** Tax inside a price that includes it, or on top of one that does not. */
export function taxOn(
  amountMinor: number,
  rateBps: number,
  included: boolean,
): number {
  if (rateBps <= 0 || amountMinor <= 0) return 0;
  return included
    ? Math.round((amountMinor * rateBps) / (10000 + rateBps))
    : Math.round((amountMinor * rateBps) / 10000);
}

export function computeTax(input: TaxInput): TaxOutcome {
  const included = input.pricesIncludeTax;
  let chosen = input.lines.map((line) => ({
    line,
    rule: ruleFor(input.rules, {
      country: input.country,
      market: input.market,
      taxClass: line.taxClass,
      today: input.today,
    }),
  }));

  // Low-value schemes: the goods' value before tax must be within the limit.
  let overLimit: TaxOutcome["overLimit"] = null;
  for (const [scheme, limit] of Object.entries(schemeLimits) as Array<
    [TaxScheme, { currency: CurrencyCode; maxMinor: number }]
  >) {
    const under = chosen.filter((entry) => entry.rule?.scheme === scheme);
    if (under.length === 0) continue;
    const net = chosen.reduce((sum, entry) => {
      const tax = entry.rule
        ? taxOn(entry.line.amountMinor, entry.rule.rateBps, included)
        : 0;
      return sum + entry.line.amountMinor - (included ? tax : 0);
    }, 0);
    const value =
      input.currency === limit.currency
        ? net
        : input.convert(net, limit.currency);
    if (value === null || value > limit.maxMinor) {
      overLimit = { scheme, ...limit };
      chosen = chosen.map((entry) =>
        entry.rule?.scheme === scheme ? { ...entry, rule: null } : entry,
      );
    }
  }

  const lines = chosen.map(({ line, rule }) => ({
    key: line.key,
    rateBps: rule?.rateBps ?? 0,
    taxMinor: rule ? taxOn(line.amountMinor, rule.rateBps, included) : 0,
    ruleId: rule?.id ?? null,
  }));

  const main = chosen.reduce<(typeof chosen)[number] | null>(
    (best, entry) =>
      !best || entry.line.amountMinor > best.line.amountMinor ? entry : best,
    null,
  );
  const shippingRule =
    main?.rule && main.rule.appliesToShipping && input.shippingMinor > 0
      ? main.rule
      : null;
  const shipping = {
    rateBps: shippingRule?.rateBps ?? 0,
    taxMinor: shippingRule
      ? taxOn(input.shippingMinor, shippingRule.rateBps, included)
      : 0,
    ruleId: shippingRule?.id ?? null,
  };

  const parts = new Map<string, TaxPart>();
  const add = (rule: TaxRuleRow | null, amountMinor: number) => {
    if (!rule) return;
    const part = parts.get(rule.id);
    if (part) part.amountMinor += amountMinor;
    else
      parts.set(rule.id, {
        ruleId: rule.id,
        rateBps: rule.rateBps,
        amountMinor,
        scheme: rule.scheme,
        name: rule.name,
        countryCode: rule.countryCode,
      });
  };
  chosen.forEach((entry, index) => add(entry.rule, lines[index]!.taxMinor));
  add(shippingRule, shipping.taxMinor);
  const breakdown = [...parts.values()].filter((part) => part.amountMinor > 0);

  const taxMinor =
    lines.reduce((sum, line) => sum + line.taxMinor, 0) + shipping.taxMinor;
  return {
    pricesIncludeTax: included,
    lines,
    shipping,
    taxMinor,
    addedMinor: included ? 0 : taxMinor,
    breakdown,
    overLimit,
  };
}

/** "18%", "5.5%" */
export function rateLabel(rateBps: number): string {
  const value = rateBps / 100;
  return `${Number.isInteger(value) ? value : value.toFixed(2).replace(/0$/, "")}%`;
}

/** The rule's name in the reader's language, with its rate: "VAT 18%". */
export function partLabel(
  part: Pick<TaxPart, "name" | "rateBps">,
  locale: "en" | "ar" | "he",
  fallback: string,
): string {
  const name = part.name[locale] ?? part.name.en ?? fallback;
  return `${name || fallback} ${rateLabel(part.rateBps)}`;
}

/** Today in Israel, YYYY-MM-DD: tax rules change at midnight store time. */
export function storeDay(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}
