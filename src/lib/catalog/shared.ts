import { and, eq, isNotNull, lte, sql, type SQL } from "drizzle-orm";
import { products } from "@/db/schema";
import type { LocalizedText } from "@/db/schema/_shared";
import { defaultLocale, type Locale } from "@/i18n/config";
import { localizePath } from "@/i18n/negotiate";
import type { ShelfPrice } from "@/lib/money/pricing";

/** A product a shopper can see: active and published, with a publish time that has passed. */
export function isPublished(): SQL {
  return and(
    eq(products.status, "active"),
    isNotNull(products.publishedAt),
    lte(products.publishedAt, sql`now()`),
  )!;
}

/** Text in the reader's language, else English, else any language that has it. */
export function pick(
  text: Partial<LocalizedText> | null | undefined,
  locale: Locale,
): string {
  if (!text) return "";
  return (
    text[locale] ??
    text[defaultLocale] ??
    Object.values(text).find(Boolean) ??
    ""
  );
}

/**
 * Where a stored picture is served from. Keys that start with "/" are files shipped with the site
 * (the demo drawings); everything else is an uploaded file served by the media route (phase F).
 */
export function imageSrc(storageKey: string): string {
  return storageKey.startsWith("/")
    ? storageKey
    : `/media/${storageKey.split("/").map(encodeURIComponent).join("/")}`;
}

export const NEW_FOR_DAYS = 30;

export function isNew(publishedAt: Date | null, now = new Date()): boolean {
  return (
    publishedAt != null &&
    now.getTime() - publishedAt.getTime() < NEW_FOR_DAYS * 24 * 60 * 60 * 1000
  );
}

export type CatalogImage = {
  id: string;
  src: string;
  alt: string;
  width: number;
  height: number;
  variantId: string | null;
};

export type ProductSummary = {
  id: string;
  slug: string;
  href: string;
  title: string;
  subtitle: string | null;
  image: CatalogImage | null;
  /** The lowest price among its variants; `priceFrom` when variants cost different amounts. */
  price: ShelfPrice | null;
  priceFrom: boolean;
  hallmark: { mark: string; meaning: string } | null;
  isNew: boolean;
  soldOut: boolean;
  /** Pieces left when stock is at or under the product's low-stock threshold. */
  lowStock: number | null;
};

export const productPath = (locale: Locale, slug: string) =>
  localizePath(locale, `/product/${slug}`);
export const categoryPath = (locale: Locale, slug: string) =>
  localizePath(locale, `/shop/${slug}`);
export const collectionPath = (locale: Locale, slug: string) =>
  localizePath(locale, `/collections/${slug}`);
