import Image from "next/image";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries";
import type { ProductSummary } from "@/lib/catalog/shared";
import { cn } from "@/lib/cn";
import { ProductCard } from "./ProductCard";

type Props = {
  items: ProductSummary[];
  locale: Locale;
  dict: Dictionary;
  /** Columns on large screens. */
  columns?: 3 | 4;
  /**
   * Pictures loaded at once rather than on scrolling (the top of a listing page). The first two,
   * the main picture on a phone, are also fetched before anything else.
   */
  priorityCount?: number;
  headingLevel?: "h2" | "h3";
  className?: string;
};

/** Products in a grid: two across on phones; three from tablets up, or two then four on desktops (rows of four stay even). */
export function ProductGrid({
  items,
  locale,
  dict,
  columns = 4,
  priorityCount = 0,
  headingLevel = "h3",
  className,
}: Props) {
  return (
    <ul
      className={cn(
        "grid grid-cols-2 gap-x-4 gap-y-10 sm:gap-x-6 sm:gap-y-14",
        columns === 4 ? "lg:grid-cols-4" : "sm:grid-cols-3",
        className,
      )}
    >
      {items.map((item, index) => (
        <li key={item.id}>
          <ProductCard
            locale={locale}
            dict={dict}
            headingLevel={headingLevel}
            product={{
              name: item.title,
              href: item.href,
              material: item.subtitle,
              hallmark: item.hallmark,
              priceMinor: item.price?.amountMinor ?? 0,
              saleMinor: item.price?.saleMinor,
              currency: item.price?.currency ?? "ILS",
              priceFrom: item.priceFrom,
              isNew: item.isNew,
              soldOut: item.soldOut,
              lowStock: item.lowStock,
            }}
            image={
              item.image ? (
                <Image
                  src={item.image.src}
                  alt={item.image.alt}
                  width={item.image.width}
                  height={item.image.height}
                  sizes={
                    columns === 4
                      ? "(min-width: 1024px) 22vw, (min-width: 640px) 31vw, 48vw"
                      : "(min-width: 640px) 31vw, 48vw"
                  }
                  loading={index < priorityCount ? "eager" : "lazy"}
                  fetchPriority={
                    index < Math.min(priorityCount, 2) ? "high" : "auto"
                  }
                  className="h-full w-full object-cover"
                />
              ) : null
            }
          />
        </li>
      ))}
    </ul>
  );
}
