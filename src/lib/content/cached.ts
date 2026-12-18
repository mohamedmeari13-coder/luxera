import "server-only";
import { and, count, eq, isNotNull, lte, sql } from "drizzle-orm";
import { cache } from "react";
import { getDb } from "@/db";
import * as s from "@/db/schema";
import { locales, type Locale } from "@/i18n/config";
import { publishedPages } from "./pages";

/** The policy pages published in a language, once per request (the footer and checkout share it). */
export const getPublishedPages = cache(async (locale: Locale) =>
  publishedPages(await getDb(), locale),
);

/** Which content sections have something to show in a language, for the footer. */
export const getContentSections = cache(async (locale: Locale) => {
  const db = await getDb();
  const [articles, questions] = await Promise.all([
    db
      .select({ kind: s.articles.kind, n: count() })
      .from(s.articles)
      .innerJoin(
        s.articleTranslations,
        and(
          eq(s.articleTranslations.articleId, s.articles.id),
          eq(s.articleTranslations.locale, locale),
        ),
      )
      .where(
        and(
          isNotNull(s.articles.publishedAt),
          lte(s.articles.publishedAt, sql`now()`),
        ),
      )
      .groupBy(s.articles.kind),
    db
      .select({ n: count() })
      .from(s.faqItems)
      .innerJoin(
        s.faqTranslations,
        and(
          eq(s.faqTranslations.faqId, s.faqItems.id),
          eq(s.faqTranslations.locale, locale),
        ),
      )
      .where(eq(s.faqItems.isPublished, true)),
  ]);
  return {
    journal: articles.some((row) => row.kind === "journal" && row.n > 0),
    guides: articles.some((row) => row.kind === "guide" && row.n > 0),
    faq: (questions[0]?.n ?? 0) > 0,
  };
});

export type ContentSection = "journal" | "guides" | "faq";

/** The languages a section has something published in (for language links and redirects). */
export async function sectionLanguages(
  section: ContentSection,
): Promise<Locale[]> {
  const found = await Promise.all(
    locales.map(async (code) => (await getContentSections(code))[section]),
  );
  return locales.filter((_, index) => found[index]);
}
