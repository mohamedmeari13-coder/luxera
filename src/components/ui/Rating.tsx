import { fill, type Dictionary } from "@/i18n/dictionaries";
import { cn } from "@/lib/cn";
import { Icon } from "./Icon";

type Props = {
  value: number;
  count?: number;
  dict: Dictionary;
  className?: string;
};

/** Read-only stars, filled to the tenth. Shown only when real reviews exist. */
export function Rating({ value, count, dict, className }: Props) {
  const clamped = Math.max(0, Math.min(5, value));
  const label = fill(dict.product.rating, { rating: clamped.toFixed(1) });
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2 text-sm text-taupe",
        className,
      )}
    >
      <span className="relative inline-flex" role="img" aria-label={label}>
        <span className="flex text-line">
          {Array.from({ length: 5 }, (_, i) => (
            <Icon key={i} name="star" size={15} filled />
          ))}
        </span>
        <span
          className="absolute inset-y-0 start-0 flex overflow-hidden text-gold-ink"
          style={{ width: `${(clamped / 5) * 100}%` }}
        >
          {Array.from({ length: 5 }, (_, i) => (
            <Icon key={i} name="star" size={15} filled />
          ))}
        </span>
      </span>
      {count != null && <span>{fill(dict.product.reviews, { count })}</span>}
    </span>
  );
}
