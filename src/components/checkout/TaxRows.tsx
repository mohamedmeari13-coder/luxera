import type { Locale } from "@/i18n/config";
import { fill } from "@/i18n/dictionaries";
import type { LocalizedText } from "@/db/schema/_shared";
import { partLabel } from "@/lib/tax/engine";

type Part = { name?: LocalizedText; rateBps: number; amountMinor: number };

const label = (part: Part, locale: Locale, fallback: string) =>
  partLabel(
    { name: part.name ?? { en: fallback }, rateBps: part.rateBps },
    locale,
    fallback,
  );

/** Tax added on top of the prices: one row per rule, inside the totals list, before the total. */
export function AddedTaxRows({
  parts,
  money,
  locale,
  fallback,
}: {
  parts: Part[];
  money: (minor: number) => string;
  locale: Locale;
  fallback: string;
}) {
  return parts.map((part, index) => (
    <div key={index} className="flex justify-between gap-4">
      <dt className="text-taupe">{label(part, locale, fallback)}</dt>
      <dd className="tabular-nums text-onyx">{money(part.amountMinor)}</dd>
    </div>
  ));
}

/** Tax already inside the prices: one quiet line per rule, under the total. */
export function IncludedTax({
  parts,
  money,
  locale,
  fallback,
  template,
}: {
  parts: Part[];
  money: (minor: number) => string;
  locale: Locale;
  fallback: string;
  template: string;
}) {
  return parts.map((part, index) => (
    <p key={index} className="text-sm text-taupe">
      {fill(template, {
        tax: label(part, locale, fallback),
        amount: money(part.amountMinor),
      })}
    </p>
  ));
}
