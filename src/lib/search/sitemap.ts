import { and, eq, gt, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { htmlLang, isLocale, locales, type Locale } from "@/i18n/config";
import { localizePath } from "@/i18n/negotiate";
import { isPublished } from "@/lib/catalog/shared";
import { articleSitemap } from "@/lib/content/articles";

/*
 * The list of public pages for search engines. Each page is listed once per language, with its
 * other-language versions beside it, so engines show the right language to the right reader.
 * Only what a visitor can open is listed: published pieces, live categories and collections,
 * published policy pages, articles and questions. Private pages (bag, checkout, account, orders) never are.
 */

export type SitemapEntry = {
  url: string;
  lastModified?: Date;
  alternates: { languages: Record<string, string> };
};

/** One page in every language it exists in; `paths` holds each language's path without the prefix. */
function page(
  base: string,
  paths: Partial<Record<Locale, string>>,
  lastModified?: Date,
): SitemapEntry[] {
  const present = locales.filter((code) => paths[code] !== undefined);
  const languages: Record<string, string> = {};
  for (const code of present)
    languages[htmlLang[code]] = `${base}${localizePath(code, paths[code]!)}`;
  return present.map((code) => ({
    url: `${base}${localizePath(code, paths[code]!)}`,
    lastModified,
    alternates: { languages },
  }));
}

function same(path: string): Record<Locale, string> {
  return Object.fromEntries(locales.map((code) => [code, path])) as Record<
    Locale,
    string
  >;
}

type Slugged = { id: string; locale: string; slug: string; updatedAt: Date };

function bySlug(
  rows: Slugged[],
  prefix: string,
): Array<{ paths: Partial<Record<Locale, string>>; updatedAt: Date }> {
  const grouped = new Map<
    string,
    { paths: Partial<Record<Locale, string>>; updatedAt: Date }
  >();
  for (const row of rows) {
    if (!isLocale(row.locale)) continue;
    const entry = grouped.get(row.id) ?? {
      paths: {},
      updatedAt: row.updatedAt,
    };
    entry.paths[row.locale] = `${prefix}/${row.slug}`;
    if (row.updatedAt > entry.updatedAt) entry.updatedAt = row.updatedAt;
    grouped.set(row.id, entry);
  }
  return [...grouped.values()];
}

export async function sitemapEntries(
  db: Database,
  base: string,
): Promise<SitemapEntry[]> {
  const [products, categories, collections, policies] = await Promise.all([
    db
      .select({
        id: s.products.id,
        locale: s.productTranslations.locale,
        slug: s.productTranslations.slug,
        updatedAt: s.products.updatedAt,
      })
      .from(s.products)
      .innerJoin(
        s.productTranslations,
        eq(s.productTranslations.productId, s.products.id),
      )
      .where(isPublished()),
    db
      .select({
        id: s.categories.id,
        locale: s.categoryTranslations.locale,
        slug: s.categoryTranslations.slug,
        updatedAt: s.categories.updatedAt,
      })
      .from(s.categories)
      .innerJoin(
        s.categoryTranslations,
        eq(s.categoryTranslations.categoryId, s.categories.id),
      )
      .where(eq(s.categories.isActive, true)),
    db
      .select({
        id: s.collections.id,
        locale: s.collectionTranslations.locale,
        slug: s.collectionTranslations.slug,
        updatedAt: s.collections.updatedAt,
      })
      .from(s.collections)
      .innerJoin(
        s.collectionTranslations,
        eq(s.collectionTranslations.collectionId, s.collections.id),
      )
      .where(
        and(
          eq(s.collections.isActive, true),
          or(
            isNull(s.collections.startsAt),
            lte(s.collections.startsAt, sql`now()`),
          ),
          or(
            isNull(s.collections.endsAt),
            gt(s.collections.endsAt, sql`now()`),
          ),
        ),
      ),
    db
      .select({
        kind: s.storePages.kind,
        locale: s.storePages.locale,
        updatedAt: s.storePages.updatedAt,
      })
      .from(s.storePages)
      .where(isNotNull(s.storePages.publishedAt)),
  ]);

  const entries: SitemapEntry[] = [
    ...page(base, same("/")),
    ...page(base, same("/shop")),
  ];
  for (const c of bySlug(categories, "/shop"))
    entries.push(...page(base, c.paths, c.updatedAt));
  for (const c of bySlug(collections, "/collections"))
    entries.push(...page(base, c.paths, c.updatedAt));
  for (const p of bySlug(products, "/product"))
    entries.push(...page(base, p.paths, p.updatedAt));
  const policyKinds = new Map<string, Slugged[]>();
  for (const row of policies)
    policyKinds.set(row.kind, [
      ...(policyKinds.get(row.kind) ?? []),
      {
        id: row.kind,
        locale: row.locale,
        slug: row.kind,
        updatedAt: row.updatedAt,
      },
    ]);
  for (const [kind, rows] of policyKinds)
    for (const p of bySlug(
      kind === "about" ? rows.map((row) => ({ ...row, slug: "about" })) : rows,
      kind === "about" ? "" : "/policies",
    ))
      entries.push(...page(base, p.paths, p.updatedAt));

  const [articles, faqLanguages] = await Promise.all([
    articleSitemap(db),
    db
      .selectDistinct({ locale: s.faqTranslations.locale })
      .from(s.faqTranslations)
      .innerJoin(s.faqItems, eq(s.faqItems.id, s.faqTranslations.faqId))
      .where(eq(s.faqItems.isPublished, true)),
  ]);
  const only = (codes: readonly string[], path: string) =>
    Object.fromEntries(
      codes.filter(isLocale).map((code) => [code, path]),
    ) as Partial<Record<Locale, string>>;
  for (const [kind, path] of [
    ["journal", "/journal"],
    ["guide", "/guides"],
  ] as const) {
    const own = articles.filter((article) => article.kind === kind);
    if (own.length === 0) continue;
    entries.push(
      ...page(base, only([...new Set(own.flatMap((a) => a.languages))], path)),
    );
    for (const article of own)
      entries.push(
        ...page(
          base,
          only(article.languages, `${path}/${article.slug}`),
          article.updatedAt,
        ),
      );
  }
  if (faqLanguages.length)
    entries.push(
      ...page(
        base,
        only(
          faqLanguages.map((row) => row.locale),
          "/faq",
        ),
      ),
    );
  entries.push(...page(base, same("/contact")));
  return entries;
}

/** Paths search engines are asked to leave alone (they also say "noindex" themselves). */
export function privatePaths(): string[] {
  const perLanguage = [
    "/account",
    "/bag",
    "/checkout",
    "/order",
    "/search",
    "/unsubscribe",
    "/newsletter",
    "/dev",
    "/brand",
  ];
  return [
    "/admin",
    "/api/",
    ...locales.flatMap((code) =>
      perLanguage.map((path) => localizePath(code, path)),
    ),
  ];
}
