"use client";

import { useEffect, useId, useRef } from "react";
import { setDisplayCurrency } from "@/app/actions/preferences";
import { Icon } from "@/components/ui/Icon";
import type { CurrencyCode } from "@/lib/money/currencies";

type Option = { code: CurrencyCode; symbol: string; name: string };

/**
 * Currency choice. Changing the select saves at once; without JavaScript the Apply button does.
 * The page then shows every price in the chosen currency.
 */
export function CurrencyForm({
  current,
  options,
  label,
  applyLabel,
}: {
  current: CurrencyCode;
  options: Option[];
  label: string;
  applyLabel: string;
}) {
  const id = useId();
  const select = useRef<HTMLSelectElement>(null);

  // React resets a form once its action is done, back to the options selected by default. A select
  // only reads its default when first drawn, so mark the saved currency as the default each time.
  useEffect(() => {
    if (!select.current) return;
    for (const option of Array.from(select.current.options))
      option.defaultSelected = option.value === current;
    select.current.value = current;
  }, [current]);

  return (
    <form action={setDisplayCurrency} className="flex items-center">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <div className="relative">
        <select
          ref={select}
          id={id}
          name="currency"
          defaultValue={current}
          onChange={(event) => event.currentTarget.form?.requestSubmit()}
          className="h-10 cursor-pointer appearance-none rounded-[var(--radius-control)] bg-transparent ps-2 pe-7 text-sm text-onyx hover:bg-onyx/[0.04]"
        >
          {options.map((option) => (
            <option key={option.code} value={option.code} title={option.name}>
              {option.symbol} {option.code}
            </option>
          ))}
        </select>
        <Icon
          name="chevronDown"
          size={14}
          className="pointer-events-none absolute end-2 top-1/2 -translate-y-1/2"
        />
      </div>
      <noscript>
        <button type="submit" className="ms-2 text-sm underline">
          {applyLabel}
        </button>
      </noscript>
    </form>
  );
}
