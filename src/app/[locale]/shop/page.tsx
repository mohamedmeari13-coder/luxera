import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  isRefinedListing,
  ProductListing,
} from "@/components/catalog/ProductListing";
import { isLocale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import { getMenuCategories } from "@/lib/catalog/categories";
import { categoryPath } from "@/lib/catalog/shared";
import { pageAlternates } from "@/lib/seo";

export async function generateMetadata({
  params,
  searchParams,
}: PageProps<"/[locale]/shop">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const dict = getDictionary(locale);
  return {
    title: dict.catalog.allTitle,
    description: dict.catalog.allDescription,
    alternates: pageAlternates(locale, "/shop"),
    robots: isRefinedListing(await searchParams)
      ? { index: false, follow: true }
      : undefined,
  };
}

export default async function ShopPage({
  params,
  searchParams,
}: PageProps<"/[locale]/shop">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const dict = getDictionary(locale);
  const categories = await getMenuCategories(locale);
  return (
    <ProductListing
      locale={locale}
      dict={dict}
      title={dict.catalog.allTitle}
      description={dict.catalog.allDescription}
      breadcrumbs={[
        { label: dict.nav.home, href: localizePath(locale, "/") },
        { label: dict.catalog.allTitle },
      ]}
      sections={categories.map((c) => ({
        href: categoryPath(locale, c.slug),
        label: c.name,
      }))}
      scope={{}}
      searchParams={await searchParams}
      basePath={localizePath(locale, "/shop")}
    />
  );
}
