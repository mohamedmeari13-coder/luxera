"use client";

import { useRef } from "react";
import { updateBagLine } from "@/app/actions/bag";

/** A line's quantity. Changing it saves at once; without JavaScript an Update button does it. */
export function QuantityForm({
  lineId,
  quantity,
  max,
  label,
  updateLabel,
}: {
  lineId: string;
  quantity: number;
  max: number;
  label: string;
  updateLabel: string;
}) {
  const form = useRef<HTMLFormElement>(null);
  const id = `qty-${lineId}`;
  const choices = Array.from(
    { length: Math.max(max, quantity) },
    (_, index) => index + 1,
  );
  return (
    <form ref={form} action={updateBagLine} className="flex items-center gap-2">
      <input type="hidden" name="lineId" value={lineId} />
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <select
        id={id}
        name="quantity"
        defaultValue={quantity}
        key={quantity}
        onChange={() => form.current?.requestSubmit()}
        className="h-10 min-w-16 cursor-pointer rounded-[var(--radius-control)] border border-stroke bg-ivory px-3 text-[0.9375rem] tabular-nums text-onyx focus:border-onyx focus:outline-2 focus:outline-offset-2 focus:outline-gold-ink"
      >
        {choices.map((value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </select>
      <noscript>
        <button type="submit" className="text-sm underline">
          {updateLabel}
        </button>
      </noscript>
    </form>
  );
}
