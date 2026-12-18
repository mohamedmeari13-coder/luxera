import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import {
  isRefinedListing,
  ProductListing,
} from "@/components/catalog/ProductListing";
import { isLocale, locales, type Locale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import {
  ancestorsOf,
  childrenOf,
  descendantIds,
  findCategory,
  getCategories,
} from "@/lib/catalog/categories";
import { categoryPath } from "@/lib/catalog/shared";
import { localizedAlternates, metaDescription } from "@/lib/seo";
import { JsonLd } from "@/components/seo/JsonLd";
import { env } from "@/lib/env";
import { breadcrumbLd } from "@/lib/search/structured";

export async function generateMetadata({
  params,
  searchParams,
}: PageProps<"/[locale]/shop/[slug]">): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!isLocale(locale)) return {};
  const found = await findCategory(locale, slug);
  if (!found) return {};
  const { category } = found;
  return {
    title: category.seoTitle ?? category.name,
    description: metaDescription(
      category.seoDescription ?? category.description,
    ),
    alternates: localizedAlternates(
      locale,
      Object.fromEntries(
        locales.map((code) => [code, `/shop/${category.slugs[code]}`]),
      ) as Record<Locale, string>,
    ),
    robots: isRefinedListing(await searchParams)
      ? { index: false, follow: true }
      : undefined,
  };
}

export default async function CategoryPage({
  params,
  searchParams,
}: PageProps<"/[locale]/shop/[slug]">) {
  const { locale, slug } = await params;
  if (!isLocale(locale)) notFound();
  const found = await findCategory(locale, slug);
  if (!found) notFound();
  if (found.canonicalSlug !== slug)
    permanentRedirect(categoryPath(locale, found.canonicalSlug));

  const dict = getDictionary(locale);
  const { category } = found;
  const list = await getCategories(locale);
  const parents = ancestorsOf(list, category);
  const parent = parents.at(-1);
  // A category with its own sections lists them; a section lists its siblings, with "All" for the parent.
  const owner = childrenOf(list, category.id).some((c) => c.productCount > 0)
    ? category
    : parent;
  const sections = owner
    ? [
        {
          href: categoryPath(locale, owner.slug),
          label: dict.catalog.all,
          current: owner.id === category.id,
        },
        ...childrenOf(list, owner.id)
          .filter((c) => c.productCount > 0)
          .map((c) => ({
            href: categoryPath(locale, c.slug),
            label: c.name,
            current: c.id === category.id,
          })),
      ]
    : undefined;

  const base = env().APP_URL;
  const crumbs = breadcrumbLd([
    { name: dict.nav.home, url: `${base}${localizePath(locale, "/")}` },
    ...[...parents, category].map((c) => ({
      name: c.name,
      url: `${base}${categoryPath(locale, c.slug)}`,
    })),
  ]);

  return (
    <>
      <JsonLd data={crumbs} />
      <ProductListing
        locale={locale}
        dict={dict}
        title={category.name}
        description={category.description}
        breadcrumbs={[
          { label: dict.nav.home, href: localizePath(locale, "/") },
          ...parents.map((p) => ({
            label: p.name,
            href: categoryPath(locale, p.slug),
          })),
          { label: category.name },
        ]}
        sections={sections}
        scope={{ categoryIds: descendantIds(list, category.id) }}
        searchParams={await searchParams}
        basePath={categoryPath(locale, category.slug)}
      />
    </>
  );
}
