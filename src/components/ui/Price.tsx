import type { Locale } from "@/i18n/config";
import { fill, type Dictionary } from "@/i18n/dictionaries";
import { cn } from "@/lib/cn";
import type { CurrencyCode } from "@/lib/money/currencies";
import { formatMoney } from "@/lib/money/format";

type Props = {
  amountMinor: number;
  /** A sale price below amountMinor. */
  saleMinor?: number | null;
  currency: CurrencyCode;
  locale: Locale;
  dict: Dictionary;
  size?: "sm" | "md" | "lg";
  className?: string;
};

const sizes = { sm: "text-sm", md: "text-[0.9375rem]", lg: "text-xl" };

/** A price, or a sale price beside the price it replaces. Screen readers hear "Was …, now …". */
export function Price({
  amountMinor,
  saleMinor,
  currency,
  locale,
  dict,
  size = "md",
  className,
}: Props) {
  const regular = formatMoney(amountMinor, currency, locale);
  const onSale = saleMinor != null && saleMinor < amountMinor;
  if (!onSale) {
    return (
      <span
        className={cn("tabular-nums text-onyx", sizes[size], className)}
        dir="auto"
      >
        {regular}
      </span>
    );
  }
  const sale = formatMoney(saleMinor, currency, locale);
  return (
    <span
      className={cn(
        "inline-flex flex-wrap items-baseline gap-x-2.5 tabular-nums",
        sizes[size],
        className,
      )}
    >
      <span className="sr-only">
        {fill(dict.product.salePrice, { was: regular, now: sale })}
      </span>
      <span aria-hidden="true" className="text-garnet">
        {sale}
      </span>
      <s aria-hidden="true" className="text-taupe decoration-taupe/70">
        {regular}
      </s>
    </span>
  );
}
