import Link from "next/link";
import type { ReactNode } from "react";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { Icon } from "@/components/ui/Icon";
import type { Locale } from "@/i18n/config";
import { fill, type Dictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import {
  getFacets,
  isSortKey,
  listProducts,
  sortKeys,
  type ListingScope,
  type SortKey,
} from "@/lib/catalog/listing";
import { cn } from "@/lib/cn";
import { getDisplayCurrency } from "@/lib/preferences";
import { ListingForm } from "./ListingForm";
import { ProductGrid } from "./ProductGrid";

export type SearchParams = Record<string, string | string[] | undefined>;

type Props = {
  locale: Locale;
  dict: Dictionary;
  title: string;
  description?: string | null;
  breadcrumbs: Array<{ label: string; href?: string }>;
  /** Sub-sections shown as links under the title (a category's own categories). */
  sections?: Array<{ href: string; label: string; current?: boolean }>;
  scope: ListingScope;
  searchParams: SearchParams;
  /** This page's address without any query. */
  basePath: string;
  /** Extra fields the form keeps (the search words on the search page). */
  hidden?: Record<string, string>;
  /** Shown above the results (the search box on the search page). */
  intro?: ReactNode;
  /** What to say when nothing is here before any filter (a category not stocked yet, a search with no match). */
  emptyMessage?: string;
};

const many = (value: string | string[] | undefined) =>
  value == null ? [] : Array.isArray(value) ? value : [value];
const one = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

/** Reads the shopper's filter, sort and page choices from the address. Unknown values are ignored. */
export function readListingQuery(
  searchParams: SearchParams,
  attributeCodes: string[],
) {
  const sort = one(searchParams.sort);
  const page = Number.parseInt(one(searchParams.page) ?? "1", 10);
  const values: Record<string, string[]> = {};
  for (const code of attributeCodes) {
    const chosen = many(searchParams[code]).filter((v) =>
      /^[a-z0-9_]{1,40}$/.test(v),
    );
    if (chosen.length > 0) values[code] = [...new Set(chosen)].slice(0, 20);
  }
  return {
    sort: isSortKey(sort) ? sort : ("featured" as SortKey),
    page: Number.isFinite(page) && page > 0 ? page : 1,
    inStock: one(searchParams.stock) === "1",
    values,
  };
}

/** Whether this address is a filtered, sorted or later page (kept out of search engines). */
export function isRefinedListing(searchParams: SearchParams): boolean {
  return Object.keys(searchParams).some((key) => key !== "q");
}

const sortLabel = (dict: Dictionary, key: SortKey) =>
  ({
    featured: dict.catalog.sortFeatured,
    newest: dict.catalog.sortNewest,
    "price-asc": dict.catalog.sortPriceAsc,
    "price-desc": dict.catalog.sortPriceDesc,
  })[key];

export async function ProductListing(props: Props) {
  const { locale, dict, scope, searchParams, basePath } = props;
  const [currency, facets] = await Promise.all([
    getDisplayCurrency(),
    getFacets(locale, scope),
  ]);
  const query = readListingQuery(
    searchParams,
    facets.map((f) => f.code),
  );
  const listing = await listProducts({
    locale,
    currency,
    scope,
    filters: { values: query.values, inStock: query.inStock },
    sort: query.sort,
    page: query.page,
  });
  const filtered = query.inStock || Object.keys(query.values).length > 0;

  const pageHref = (page: number) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(searchParams))
      for (const v of many(value)) if (key !== "page") params.append(key, v);
    if (page > 1) params.set("page", String(page));
    const text = params.toString();
    return text ? `${basePath}?${text}` : basePath;
  };
  const clearHref =
    props.hidden && Object.keys(props.hidden).length > 0
      ? `${basePath}?${new URLSearchParams(props.hidden)}`
      : basePath;

  const filters = (
    <div className="flex flex-col gap-8">
      <h2 className="sr-only">{dict.catalog.filterTitle}</h2>
      {facets.map((facet) => (
        <fieldset key={facet.code}>
          <legend className="mb-3 text-sm font-medium text-onyx">
            {facet.name}
          </legend>
          <ul className="flex flex-col gap-1">
            {facet.values.map((value) => (
              <li key={value.code}>
                <label className="flex min-h-9 cursor-pointer items-center gap-3 text-[0.9375rem] text-onyx/85 hover:text-onyx">
                  <input
                    type="checkbox"
                    name={facet.code}
                    value={value.code}
                    defaultChecked={
                      query.values[facet.code]?.includes(value.code) ?? false
                    }
                    className="size-4 accent-onyx"
                  />
                  {value.swatchHex && (
                    <span
                      aria-hidden="true"
                      className="size-4 rounded-full border border-onyx/15"
                      style={{ background: value.swatchHex }}
                    />
                  )}
                  {value.name}
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      ))}
      <fieldset>
        <legend className="mb-3 text-sm font-medium text-onyx">
          {dict.catalog.availability}
        </legend>
        <label className="flex min-h-9 cursor-pointer items-center gap-3 text-[0.9375rem] text-onyx/85 hover:text-onyx">
          <input
            type="checkbox"
            name="stock"
            value="1"
            defaultChecked={query.inStock}
            className="size-4 accent-onyx"
          />
          {dict.catalog.inStock}
        </label>
      </fieldset>
      {filtered && (
        <Link
          href={clearHref}
          className="self-start text-sm text-onyx underline underline-offset-4 hover:text-gold-ink"
        >
          {dict.catalog.clearAll}
        </Link>
      )}
    </div>
  );

  const toolbar = (
    <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
      <p className="text-sm text-taupe" role="status">
        {fill(dict.catalog.results, { count: listing.total })}
      </p>
      <label className="flex items-center gap-2 text-sm text-taupe">
        {dict.catalog.sortLabel}
        <span className="relative">
          <select
            name="sort"
            defaultValue={query.sort}
            className="h-10 cursor-pointer appearance-none rounded-[var(--radius-control)] border border-stroke/60 bg-ivory ps-3 pe-8 text-sm text-onyx"
          >
            {sortKeys.map((key) => (
              <option key={key} value={key}>
                {sortLabel(dict, key)}
              </option>
            ))}
          </select>
          <Icon
            name="chevronDown"
            size={14}
            className="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-onyx"
          />
        </span>
      </label>
      {props.hidden &&
        Object.entries(props.hidden).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
    </div>
  );

  const results =
    listing.items.length > 0 ? (
      <>
        <ProductGrid
          items={listing.items}
          locale={locale}
          dict={dict}
          columns={3}
          priorityCount={3}
          headingLevel="h2"
          className="mt-8"
        />
        {listing.pageCount > 1 && (
          <nav
            aria-label={dict.catalog.pagination}
            className="mt-16 flex items-center justify-center gap-6 text-sm"
          >
            {listing.page > 1 ? (
              <Link
                href={pageHref(listing.page - 1)}
                rel="prev"
                className="flex h-11 items-center gap-2 px-2 text-onyx hover:text-gold-ink"
              >
                <Icon name="chevronEnd" size={16} className="rotate-180" />
                {dict.catalog.previous}
              </Link>
            ) : (
              <span className="w-24" />
            )}
            <span className="text-taupe">
              {fill(dict.catalog.pageOf, {
                page: listing.page,
                pages: listing.pageCount,
              })}
            </span>
            {listing.page < listing.pageCount ? (
              <Link
                href={pageHref(listing.page + 1)}
                rel="next"
                className="flex h-11 items-center gap-2 px-2 text-onyx hover:text-gold-ink"
              >
                {dict.catalog.next}
                <Icon name="chevronEnd" size={16} />
              </Link>
            ) : (
              <span className="w-24" />
            )}
          </nav>
        )}
      </>
    ) : (
      <div className="mt-16 flex flex-col items-start gap-5">
        <p className="max-w-[40ch] font-display text-2xl leading-snug text-onyx">
          {filtered
            ? dict.catalog.noMatches
            : (props.emptyMessage ?? dict.catalog.emptyHere)}
        </p>
        <Link
          href={filtered ? clearHref : localizePath(locale, "/shop")}
          className="text-[0.9375rem] text-onyx underline underline-offset-4 hover:text-gold-ink"
        >
          {filtered ? dict.catalog.clearAll : dict.catalog.backToShop}
        </Link>
      </div>
    );

  return (
    <div className="page-gutter pb-24 pt-8 sm:pt-10">
      <div className="mx-auto max-w-[var(--container-page)]">
        <Breadcrumbs label={dict.guide.youAreHere} items={props.breadcrumbs} />
        <header className="mt-8 grid gap-5 md:grid-cols-12 md:items-end">
          <h1 className="font-display text-4xl leading-[1.1] text-onyx md:col-span-7 md:text-5xl">
            {props.title}
          </h1>
          {props.description && (
            <p className="max-w-[46ch] text-[1.0625rem] leading-relaxed text-taupe md:col-span-5">
              {props.description}
            </p>
          )}
        </header>
        {props.sections && props.sections.length > 0 && (
          <nav
            aria-label={fill(dict.catalog.inThisCategory, {
              name: props.title,
            })}
            className="mt-8"
          >
            <ul className="flex flex-wrap gap-2">
              {props.sections.map((section) => (
                <li key={section.href}>
                  <Link
                    href={section.href}
                    aria-current={section.current ? "page" : undefined}
                    className={cn(
                      "flex h-10 items-center rounded-full border px-4 text-sm transition-colors",
                      section.current
                        ? "border-onyx bg-onyx text-pearl"
                        : "border-line bg-ivory text-onyx hover:border-onyx/50",
                    )}
                  >
                    {section.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
        {props.intro}
        <ListingForm
          action={basePath}
          filters={listing.total > 0 || filtered ? filters : null}
          toolbar={toolbar}
          results={results}
          showLabel={dict.catalog.showFilters}
          hideLabel={dict.catalog.hideFilters}
          applyLabel={dict.catalog.apply}
        />
      </div>
    </div>
  );
}
