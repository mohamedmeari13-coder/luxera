import type { Metadata } from "next";
import Form from "next/form";
import { notFound } from "next/navigation";
import { ProductListing } from "@/components/catalog/ProductListing";
import { Icon } from "@/components/ui/Icon";
import { isLocale } from "@/i18n/config";
import { fill, getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import { SEARCH_MAX_LENGTH } from "@/lib/catalog/listing";
import { pageAlternates } from "@/lib/seo";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/search">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const dict = getDictionary(locale);
  // Result pages are endless and thin: kept out of search engines, links still followed.
  return {
    title: dict.search.title,
    alternates: pageAlternates(locale, "/search"),
    robots: { index: false, follow: true },
  };
}

export default async function SearchPage({
  params,
  searchParams,
}: PageProps<"/[locale]/search">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const dict = getDictionary(locale);
  const query = await searchParams;
  const raw = Array.isArray(query.q) ? query.q[0] : query.q;
  const q = (raw ?? "").trim().slice(0, SEARCH_MAX_LENGTH);
  const basePath = localizePath(locale, "/search");

  const box = (
    <Form
      action={basePath}
      role="search"
      className="mt-8 flex max-w-2xl items-stretch border-b border-onyx/70 focus-within:border-gold-ink"
    >
      <label htmlFor="search-q" className="sr-only">
        {dict.search.label}
      </label>
      <input
        id="search-q"
        type="search"
        name="q"
        defaultValue={q}
        maxLength={SEARCH_MAX_LENGTH}
        placeholder={dict.search.placeholder}
        autoComplete="off"
        enterKeyHint="search"
        autoFocus={!q}
        className="h-14 min-w-0 flex-1 bg-transparent text-xl text-onyx placeholder:text-taupe/70 focus:outline-none"
      />
      <button
        type="submit"
        className="flex items-center gap-2 px-3 text-[0.9375rem] text-onyx hover:text-gold-ink"
      >
        <Icon name="search" size={20} />
        <span className="sr-only sm:not-sr-only">{dict.search.submit}</span>
      </button>
    </Form>
  );

  if (!q) {
    return (
      <div className="page-gutter pb-24 pt-10 sm:pt-14">
        <div className="mx-auto max-w-[var(--container-page)]">
          <h1 className="font-display text-4xl text-onyx md:text-5xl">
            {dict.search.title}
          </h1>
          {box}
          <p className="mt-4 text-[0.9375rem] text-taupe">{dict.search.hint}</p>
        </div>
      </div>
    );
  }

  return (
    <ProductListing
      locale={locale}
      dict={dict}
      title={fill(dict.search.resultsFor, { query: q })}
      breadcrumbs={[
        { label: dict.nav.home, href: localizePath(locale, "/") },
        { label: dict.search.title },
      ]}
      scope={{ search: q }}
      searchParams={query}
      basePath={basePath}
      hidden={{ q }}
      intro={box}
      emptyMessage={fill(dict.search.none, { query: q })}
    />
  );
}
