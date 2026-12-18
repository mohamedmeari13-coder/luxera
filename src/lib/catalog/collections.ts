import "server-only";
import { and, asc, eq, gt, isNull, lte, or, sql } from "drizzle-orm";
import { cache } from "react";
import { getDb } from "@/db";
import { collections, collectionTranslations } from "@/db/schema";
import { defaultLocale, locales, type Locale } from "@/i18n/config";

export type Collection = {
  id: string;
  code: string;
  isFeatured: boolean;
  title: string;
  slug: string;
  slugs: Record<Locale, string>;
  description: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
};

/** Collections that are switched on and inside their dates, in the owner's order. */
export const getCollections = cache(
  async (locale: Locale): Promise<Collection[]> => {
    const db = await getDb();
    const [rows, translations] = await Promise.all([
      db
        .select()
        .from(collections)
        .where(
          and(
            eq(collections.isActive, true),
            or(
              isNull(collections.startsAt),
              lte(collections.startsAt, sql`now()`),
            ),
            or(isNull(collections.endsAt), gt(collections.endsAt, sql`now()`)),
          ),
        )
        .orderBy(asc(collections.sort)),
      db.select().from(collectionTranslations),
    ]);
    return rows.flatMap((row) => {
      const own = translations.filter((t) => t.collectionId === row.id);
      const text =
        own.find((t) => t.locale === locale) ??
        own.find((t) => t.locale === defaultLocale) ??
        own[0];
      if (!text) return [];
      return [
        {
          id: row.id,
          code: row.code,
          isFeatured: row.isFeatured,
          title: text.title,
          slug: text.slug,
          slugs: Object.fromEntries(
            locales.map((code) => [
              code,
              (own.find((t) => t.locale === code) ?? text).slug,
            ]),
          ) as Record<Locale, string>,
          description: text.description,
          seoTitle: text.seoTitle,
          seoDescription: text.seoDescription,
        },
      ];
    });
  },
);

export async function findCollection(
  locale: Locale,
  slug: string,
): Promise<Collection | null> {
  const list = await getCollections(locale);
  return (
    list.find((c) => c.slug === slug) ??
    list.find((c) => Object.values(c.slugs).includes(slug)) ??
    null
  );
}
