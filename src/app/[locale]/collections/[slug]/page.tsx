import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import {
  isRefinedListing,
  ProductListing,
} from "@/components/catalog/ProductListing";
import { isLocale, locales, type Locale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import { findCollection } from "@/lib/catalog/collections";
import { collectionPath } from "@/lib/catalog/shared";
import { localizedAlternates, metaDescription } from "@/lib/seo";

export async function generateMetadata({
  params,
  searchParams,
}: PageProps<"/[locale]/collections/[slug]">): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!isLocale(locale)) return {};
  const collection = await findCollection(locale, slug);
  if (!collection) return {};
  return {
    title: collection.seoTitle ?? collection.title,
    description: metaDescription(
      collection.seoDescription ?? collection.description,
    ),
    alternates: localizedAlternates(
      locale,
      Object.fromEntries(
        locales.map((code) => [code, `/collections/${collection.slugs[code]}`]),
      ) as Record<Locale, string>,
    ),
    robots: isRefinedListing(await searchParams)
      ? { index: false, follow: true }
      : undefined,
  };
}

export default async function CollectionPage({
  params,
  searchParams,
}: PageProps<"/[locale]/collections/[slug]">) {
  const { locale, slug } = await params;
  if (!isLocale(locale)) notFound();
  const collection = await findCollection(locale, slug);
  if (!collection) notFound();
  if (collection.slug !== slug)
    permanentRedirect(collectionPath(locale, collection.slug));
  const dict = getDictionary(locale);
  return (
    <ProductListing
      locale={locale}
      dict={dict}
      title={collection.title}
      description={collection.description}
      breadcrumbs={[
        { label: dict.nav.home, href: localizePath(locale, "/") },
        { label: dict.nav.collections },
        { label: collection.title },
      ]}
      scope={{ collectionId: collection.id }}
      searchParams={await searchParams}
      basePath={collectionPath(locale, collection.slug)}
    />
  );
}
