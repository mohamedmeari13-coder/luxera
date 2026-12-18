import { and, asc, desc, eq, isNotNull, lte, ne, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { locales, type Locale } from "@/i18n/config";

/*
 * The journal and the guides. An article has one address in every language and is shown in each
 * language it has text for, once published. Its text uses the same plain format as the store's
 * pages (a blank line between paragraphs, "## " for a heading, "- " for a list item), so no HTML
 * from the panel reaches the shop.
 */

export type ArticleKind = (typeof s.articleKinds)[number];

export const isArticleKind = (value: string): value is ArticleKind =>
  (s.articleKinds as readonly string[]).includes(value);

export const ARTICLE_LIMITS = {
  title: 160,
  excerpt: 300,
  body: 60_000,
  seoTitle: 70,
  seoDescription: 300,
  slug: 80,
} as const;

export type ArticleText = {
  title: string;
  excerpt: string;
  body: string;
  seoTitle: string;
  seoDescription: string;
};

export class ArticleRefused extends Error {
  constructor(
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = "ArticleRefused";
  }
}

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const languageName: Record<Locale, string> = {
  en: "English",
  ar: "Arabic",
  he: "Hebrew",
};

/** Published articles of one kind that have text in a language, newest first. */
export async function publishedArticles(
  db: Database,
  kind: ArticleKind,
  locale: Locale,
  limit = 60,
) {
  return db
    .select({
      id: s.articles.id,
      slug: s.articles.slug,
      coverMediaId: s.articles.coverMediaId,
      publishedAt: s.articles.publishedAt,
      title: s.articleTranslations.title,
      excerpt: s.articleTranslations.excerpt,
    })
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
        eq(s.articles.kind, kind),
        isNotNull(s.articles.publishedAt),
        lte(s.articles.publishedAt, sql`now()`),
      ),
    )
    .orderBy(desc(s.articles.publishedAt), asc(s.articles.id))
    .limit(limit);
}

/** One published article in a language, with the languages it exists in (for hreflang links). */
export async function publishedArticle(
  db: Database,
  kind: ArticleKind,
  slug: string,
  locale: Locale,
) {
  if (!SLUG.test(slug)) return null;
  const [article] = await db
    .select()
    .from(s.articles)
    .where(
      and(
        eq(s.articles.slug, slug),
        eq(s.articles.kind, kind),
        isNotNull(s.articles.publishedAt),
        lte(s.articles.publishedAt, sql`now()`),
      ),
    );
  if (!article) return null;
  const texts = await db
    .select()
    .from(s.articleTranslations)
    .where(eq(s.articleTranslations.articleId, article.id));
  const text = texts.find((row) => row.locale === locale);
  if (!text) return null;
  return {
    article,
    text,
    languages: locales.filter((code) =>
      texts.some((row) => row.locale === code),
    ),
  };
}

/** The languages a published article is written in; none when there is no such article. */
export async function publishedArticleLanguages(
  db: Database,
  kind: ArticleKind,
  slug: string,
): Promise<Locale[]> {
  if (!SLUG.test(slug)) return [];
  const rows = await db
    .select({ locale: s.articleTranslations.locale })
    .from(s.articles)
    .innerJoin(
      s.articleTranslations,
      eq(s.articleTranslations.articleId, s.articles.id),
    )
    .where(
      and(
        eq(s.articles.slug, slug),
        eq(s.articles.kind, kind),
        isNotNull(s.articles.publishedAt),
        lte(s.articles.publishedAt, sql`now()`),
      ),
    );
  return locales.filter((code) => rows.some((row) => row.locale === code));
}

/** Every article for the panel, newest change first. */
export async function adminArticles(db: Database) {
  const [rows, texts] = await Promise.all([
    db.select().from(s.articles).orderBy(desc(s.articles.updatedAt)),
    db
      .select({
        articleId: s.articleTranslations.articleId,
        locale: s.articleTranslations.locale,
        title: s.articleTranslations.title,
      })
      .from(s.articleTranslations),
  ]);
  return rows.map((row) => {
    const own = texts.filter((text) => text.articleId === row.id);
    const title =
      own.find((text) => text.locale === "en")?.title ?? own[0]?.title ?? "";
    return {
      ...row,
      title,
      languages: locales.filter((code) =>
        own.some((text) => text.locale === code),
      ),
    };
  });
}

export async function articleForEdit(db: Database, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [article] = await db
    .select()
    .from(s.articles)
    .where(eq(s.articles.id, id));
  if (!article) return null;
  const rows = await db
    .select()
    .from(s.articleTranslations)
    .where(eq(s.articleTranslations.articleId, id));
  const texts = Object.fromEntries(
    locales.map((locale) => {
      const row = rows.find((text) => text.locale === locale);
      return [
        locale,
        {
          title: row?.title ?? "",
          excerpt: row?.excerpt ?? "",
          body: row?.body ?? "",
          seoTitle: row?.seoTitle ?? "",
          seoDescription: row?.seoDescription ?? "",
        },
      ];
    }),
  ) as Record<Locale, ArticleText>;
  return { article, texts };
}

export type ArticleInput = {
  id: string | null;
  kind: ArticleKind;
  slug: string;
  coverMediaId: string | null;
  texts: Record<Locale, ArticleText>;
  publish: boolean;
};

/** What is wrong with an article, before anything is written. */
export function articleProblem(input: ArticleInput): ArticleRefused | null {
  if (!input.slug) return new ArticleRefused("Fill in the address.", "slug");
  if (input.slug.length > ARTICLE_LIMITS.slug || !SLUG.test(input.slug))
    return new ArticleRefused(
      "The address uses small Latin letters, digits and dashes, for example: how-to-measure-your-ring.",
      "slug",
    );
  let written = 0;
  for (const locale of locales) {
    const text = input.texts[locale];
    const name = languageName[locale];
    const any = Object.values(text).some((value) => value.trim());
    if (!any) continue;
    if (!text.title.trim())
      return new ArticleRefused(
        `${name}: fill in the title, or empty the other ${name} fields.`,
        `title_${locale}`,
      );
    if (!text.body.trim())
      return new ArticleRefused(
        `${name}: fill in the text, or empty the other ${name} fields.`,
        `body_${locale}`,
      );
    for (const key of Object.keys(ARTICLE_LIMITS) as Array<
      keyof typeof ARTICLE_LIMITS
    >) {
      if (key === "slug") continue;
      if (text[key].trim().length > ARTICLE_LIMITS[key])
        return new ArticleRefused(
          `${name}: the ${key === "seoTitle" ? "search title" : key === "seoDescription" ? "search description" : key} is longer than ${ARTICLE_LIMITS[key].toLocaleString("en")} characters.`,
          `${key}_${locale}`,
        );
    }
    written += 1;
  }
  if (written === 0)
    return new ArticleRefused(
      "Write the article in at least one language.",
      "title_en",
    );
  return null;
}

export async function saveArticle(
  db: Database,
  input: ArticleInput,
  userId: string | null,
): Promise<{ id: string; created: boolean; languages: Locale[] }> {
  const problem = articleProblem(input);
  if (problem) throw problem;
  return db.transaction(async (tx) => {
    const [taken] = await tx
      .select({ id: s.articles.id })
      .from(s.articles)
      .where(
        and(
          eq(s.articles.slug, input.slug),
          input.id ? ne(s.articles.id, input.id) : undefined,
        ),
      );
    if (taken)
      throw new ArticleRefused(
        "Another article already uses this address. Choose a different one.",
        "slug",
      );
    const now = new Date();
    let id = input.id;
    if (id) {
      const [current] = await tx
        .select({ publishedAt: s.articles.publishedAt })
        .from(s.articles)
        .where(eq(s.articles.id, id));
      if (!current) throw new ArticleRefused("This article no longer exists.");
      await tx
        .update(s.articles)
        .set({
          kind: input.kind,
          slug: input.slug,
          coverMediaId: input.coverMediaId,
          publishedAt: input.publish ? (current.publishedAt ?? now) : null,
          updatedByUserId: userId,
          updatedAt: now,
        })
        .where(eq(s.articles.id, id));
    } else {
      const [row] = await tx
        .insert(s.articles)
        .values({
          kind: input.kind,
          slug: input.slug,
          coverMediaId: input.coverMediaId,
          publishedAt: input.publish ? now : null,
          updatedByUserId: userId,
        })
        .returning({ id: s.articles.id });
      id = row!.id;
    }
    const languages: Locale[] = [];
    for (const locale of locales) {
      const text = input.texts[locale];
      const clean = {
        title: text.title.trim(),
        excerpt: text.excerpt.trim() || null,
        body: text.body.replace(/\r\n?/g, "\n").trim(),
        seoTitle: text.seoTitle.trim() || null,
        seoDescription: text.seoDescription.trim() || null,
      };
      if (!clean.title) {
        await tx
          .delete(s.articleTranslations)
          .where(
            and(
              eq(s.articleTranslations.articleId, id),
              eq(s.articleTranslations.locale, locale),
            ),
          );
        continue;
      }
      languages.push(locale);
      await tx
        .insert(s.articleTranslations)
        .values({ articleId: id, locale, ...clean })
        .onConflictDoUpdate({
          target: [
            s.articleTranslations.articleId,
            s.articleTranslations.locale,
          ],
          set: clean,
        });
    }
    return { id, created: !input.id, languages };
  });
}

export async function deleteArticle(db: Database, id: string) {
  const [row] = await db
    .delete(s.articles)
    .where(eq(s.articles.id, id))
    .returning({ slug: s.articles.slug });
  return row ?? null;
}

/** For the sitemap: every published article with the languages it exists in. */
export async function articleSitemap(db: Database) {
  const rows = await db
    .select({
      kind: s.articles.kind,
      slug: s.articles.slug,
      updatedAt: s.articles.updatedAt,
      locale: s.articleTranslations.locale,
    })
    .from(s.articles)
    .innerJoin(
      s.articleTranslations,
      eq(s.articleTranslations.articleId, s.articles.id),
    )
    .where(
      and(
        isNotNull(s.articles.publishedAt),
        lte(s.articles.publishedAt, sql`now()`),
      ),
    );
  const byArticle = new Map<
    string,
    { kind: ArticleKind; slug: string; updatedAt: Date; languages: Locale[] }
  >();
  for (const row of rows) {
    const entry = byArticle.get(row.slug) ?? {
      kind: row.kind,
      slug: row.slug,
      updatedAt: row.updatedAt,
      languages: [],
    };
    entry.languages.push(row.locale as Locale);
    byArticle.set(row.slug, entry);
  }
  return [...byArticle.values()];
}
