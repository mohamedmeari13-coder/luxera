import Link from "next/link";
import type { ReactNode } from "react";
import { Hallmark } from "@/components/brand/Hallmark";
import { Badge } from "@/components/ui/Badge";
import { Price } from "@/components/ui/Price";
import type { Locale } from "@/i18n/config";
import { fill, type Dictionary } from "@/i18n/dictionaries";
import { cn } from "@/lib/cn";
import type { CurrencyCode } from "@/lib/money/currencies";
import { formatMoney } from "@/lib/money/format";
import { WishlistToggle } from "./WishlistToggle";

export type ProductCardData = {
  name: string;
  href?: string;
  material: string | null;
  hallmark?: { mark: string; meaning: string } | null;
  priceMinor: number;
  saleMinor?: number | null;
  currency: CurrencyCode;
  /** Variants cost different amounts: the price is the lowest, shown as "From …". */
  priceFrom?: boolean;
  isNew?: boolean;
  soldOut?: boolean;
  /** Pieces left, shown when stock is low. */
  lowStock?: number | null;
};

type Props = {
  product: ProductCardData;
  image: ReactNode;
  locale: Locale;
  dict: Dictionary;
  /** The heart joins the storefront with saved wishlists (phase C); the brand guide shows it. */
  wishlist?: boolean;
  headingLevel?: "h2" | "h3";
};

/**
 * A product in a grid: a 4:5 picture on sand, then name, material with its hallmark, and price.
 * The name is the link and its hit area covers the card.
 */
export function ProductCard({
  product,
  image,
  locale,
  dict,
  wishlist = false,
  headingLevel: Heading = "h3",
}: Props) {
  const onSale =
    product.saleMinor != null && product.saleMinor < product.priceMinor;
  return (
    <article className="group relative flex flex-col gap-3.5">
      <div
        className={cn(
          "relative aspect-[4/5] overflow-hidden bg-sand",
          product.soldOut && "[&_img]:opacity-70",
        )}
      >
        <div className="h-full w-full">{image}</div>
        <div className="absolute start-3 top-3 flex gap-1.5">
          {product.soldOut ? (
            <Badge tone="outline" className="bg-pearl/90">
              {dict.product.soldOut}
            </Badge>
          ) : (
            <>
              {product.isNew && <Badge>{dict.product.new}</Badge>}
              {onSale && <Badge tone="garnet">{dict.product.sale}</Badge>}
            </>
          )}
        </div>
        {wishlist && (
          <WishlistToggle
            className="absolute end-3 top-3 z-10"
            saveLabel={fill(dict.product.saveToWishlist, {
              name: product.name,
            })}
            removeLabel={fill(dict.product.removeFromWishlist, {
              name: product.name,
            })}
          />
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <Heading className="text-lg leading-snug text-onyx sm:text-xl">
          {product.href ? (
            <Link
              href={product.href}
              className="after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-4 focus-visible:after:outline-gold-ink"
            >
              {product.name}
            </Link>
          ) : (
            product.name
          )}
        </Heading>
        {(product.material || product.hallmark) && (
          <p className="flex items-center gap-2 text-sm text-taupe">
            {product.hallmark && (
              <Hallmark
                mark={product.hallmark.mark}
                meaning={product.hallmark.meaning}
              />
            )}
            {product.material && (
              <span className="line-clamp-1">{product.material}</span>
            )}
          </p>
        )}
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          {product.priceFrom ? (
            <span className="text-[0.9375rem] tabular-nums text-onyx">
              {fill(dict.catalog.from, {
                price: formatMoney(
                  onSale ? product.saleMinor! : product.priceMinor,
                  product.currency,
                  locale,
                ),
              })}
            </span>
          ) : (
            <Price
              amountMinor={product.priceMinor}
              saleMinor={product.saleMinor}
              currency={product.currency}
              locale={locale}
              dict={dict}
            />
          )}
          {!product.soldOut && product.lowStock != null && (
            <span className="text-sm text-topaz">
              {fill(dict.product.lowStock, { count: product.lowStock })}
            </span>
          )}
        </div>
      </div>
    </article>
  );
}
