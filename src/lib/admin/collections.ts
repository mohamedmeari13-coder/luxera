import { and, asc, count, eq, inArray, ne, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { locales, type Locale } from "@/i18n/config";
import { slugify } from "./products";

/*
 * Collections (gift edits, featured selections): hand-picked pieces in the owner's order, with a
 * name, address and text in each language. A collection shows in the shop while switched on and
 * inside its dates; a featured one is also offered on the homepage and in the menu of collections.
 */

export const COLLECTION_LIMITS = {
  code: 40,
  title: 120,
  description: 2000,
  seoTitle: 70,
  seoDescription: 300,
  pieces: 200,
} as const;

export type CollectionText = {
  title: string;
  slug: string;
  description: string;
  seoTitle: string;
  seoDescription: string;
};

export class CollectionRefused extends Error {
  constructor(
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = "CollectionRefused";
  }
}

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const CODE = /^[a-z0-9]+([_-][a-z0-9]+)*$/;
const languageName: Record<Locale, string> = {
  en: "English",
  ar: "Arabic",
  he: "Hebrew",
};

export async function adminCollections(db: Database) {
  const [rows, texts, pieces] = await Promise.all([
    db
      .select()
      .from(s.collections)
      .orderBy(asc(s.collections.sort), asc(s.collections.code)),
    db
      .select({
        collectionId: s.collectionTranslations.collectionId,
        locale: s.collectionTranslations.locale,
        title: s.collectionTranslations.title,
        slug: s.collectionTranslations.slug,
      })
      .from(s.collectionTranslations),
    db
      .select({ collectionId: s.collectionProducts.collectionId, n: count() })
      .from(s.collectionProducts)
      .groupBy(s.collectionProducts.collectionId),
  ]);
  return rows.map((row) => {
    const own = texts.filter((text) => text.collectionId === row.id);
    const english = own.find((text) => text.locale === "en") ?? own[0];
    return {
      ...row,
      title: english?.title ?? row.code,
      slug: english?.slug ?? null,
      languages: locales.filter((code) =>
        own.some((text) => text.locale === code),
      ),
      pieces: pieces.find((p) => p.collectionId === row.id)?.n ?? 0,
    };
  });
}

export async function collectionForEdit(db: Database, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await db
    .select()
    .from(s.collections)
    .where(eq(s.collections.id, id));
  if (!row) return null;
  const [rows, pieces] = await Promise.all([
    db
      .select()
      .from(s.collectionTranslations)
      .where(eq(s.collectionTranslations.collectionId, id)),
    db
      .select({
        productId: s.collectionProducts.productId,
        sort: s.collectionProducts.sort,
        sku: s.products.sku,
        status: s.products.status,
        title: s.productTranslations.title,
      })
      .from(s.collectionProducts)
      .innerJoin(s.products, eq(s.products.id, s.collectionProducts.productId))
      .leftJoin(
        s.productTranslations,
        and(
          eq(s.productTranslations.productId, s.products.id),
          eq(s.productTranslations.locale, "en"),
        ),
      )
      .where(eq(s.collectionProducts.collectionId, id))
      .orderBy(asc(s.collectionProducts.sort), asc(s.products.sku)),
  ]);
  const texts = Object.fromEntries(
    locales.map((locale) => {
      const text = rows.find((r) => r.locale === locale);
      return [
        locale,
        {
          title: text?.title ?? "",
          slug: text?.slug ?? "",
          description: text?.description ?? "",
          seoTitle: text?.seoTitle ?? "",
          seoDescription: text?.seoDescription ?? "",
        },
      ];
    }),
  ) as Record<Locale, CollectionText>;
  return { collection: row, texts, pieces };
}

export type CollectionInput = {
  id: string | null;
  code: string;
  isActive: boolean;
  isFeatured: boolean;
  startsAt: Date | null;
  endsAt: Date | null;
  sort: number;
  texts: Record<Locale, CollectionText>;
  productIds: string[];
};

/** Fills an empty address from the title; nothing else is changed. */
export function withSlugs(
  texts: Record<Locale, CollectionText>,
): Record<Locale, CollectionText> {
  const english = slugify(texts.en.title);
  return Object.fromEntries(
    locales.map((locale) => {
      const text = texts[locale];
      const slug =
        text.slug.trim().toLowerCase() ||
        (text.title.trim() ? slugify(text.title) || english : "");
      return [locale, { ...text, slug }];
    }),
  ) as Record<Locale, CollectionText>;
}

export function collectionProblem(
  input: CollectionInput,
): CollectionRefused | null {
  if (!input.code || input.code.length > COLLECTION_LIMITS.code)
    return new CollectionRefused(
      "Fill in a short code for the collection, for example: gifts-for-her.",
      "code",
    );
  if (!CODE.test(input.code))
    return new CollectionRefused(
      "The code uses small Latin letters and digits, with dashes or underscores between words.",
      "code",
    );
  if (input.startsAt && input.endsAt && input.endsAt <= input.startsAt)
    return new CollectionRefused("The end comes after the start.", "endsAt");
  for (const locale of locales) {
    const text = input.texts[locale];
    const name = languageName[locale];
    if (!text.title.trim())
      return new CollectionRefused(
        `${name}: fill in the collection's name. A collection has its name in all three languages.`,
        `title_${locale}`,
      );
    if (text.title.trim().length > COLLECTION_LIMITS.title)
      return new CollectionRefused(
        `${name}: keep the name to ${COLLECTION_LIMITS.title} characters.`,
        `title_${locale}`,
      );
    if (!SLUG.test(text.slug))
      return new CollectionRefused(
        `${name}: the address uses small Latin letters, digits and dashes, for example: gifts-for-her.`,
        `slug_${locale}`,
      );
    for (const key of ["description", "seoTitle", "seoDescription"] as const)
      if (text[key].trim().length > COLLECTION_LIMITS[key])
        return new CollectionRefused(
          `${name}: keep it to ${COLLECTION_LIMITS[key].toLocaleString("en")} characters.`,
          `${key}_${locale}`,
        );
  }
  if (input.productIds.length > COLLECTION_LIMITS.pieces)
    return new CollectionRefused(
      `A collection holds up to ${COLLECTION_LIMITS.pieces} pieces.`,
      "productIds",
    );
  if (input.isActive && input.productIds.length === 0)
    return new CollectionRefused(
      "Choose at least one piece before switching the collection on.",
      "productIds",
    );
  return null;
}

/**
 * Saves a collection. Pieces already in it keep their place; newly ticked pieces join at the end.
 */
export async function saveCollection(
  db: Database,
  input: CollectionInput,
): Promise<{ id: string; created: boolean }> {
  const problem = collectionProblem(input);
  if (problem) throw problem;
  return db.transaction(async (tx) => {
    const [codeTaken] = await tx
      .select({ id: s.collections.id })
      .from(s.collections)
      .where(
        and(
          eq(s.collections.code, input.code),
          input.id ? ne(s.collections.id, input.id) : undefined,
        ),
      );
    if (codeTaken)
      throw new CollectionRefused(
        "Another collection already uses this code.",
        "code",
      );
    for (const locale of locales) {
      const [slugTaken] = await tx
        .select({ id: s.collectionTranslations.collectionId })
        .from(s.collectionTranslations)
        .where(
          and(
            eq(s.collectionTranslations.locale, locale),
            eq(s.collectionTranslations.slug, input.texts[locale].slug),
            input.id
              ? ne(s.collectionTranslations.collectionId, input.id)
              : undefined,
          ),
        );
      if (slugTaken)
        throw new CollectionRefused(
          `${languageName[locale]}: another collection already uses this address.`,
          `slug_${locale}`,
        );
    }
    const values = {
      code: input.code,
      kind: "manual" as const,
      isActive: input.isActive,
      isFeatured: input.isFeatured,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      sort: input.sort,
      updatedAt: new Date(),
    };
    let id = input.id;
    if (id) {
      const [row] = await tx
        .update(s.collections)
        .set(values)
        .where(eq(s.collections.id, id))
        .returning({ id: s.collections.id });
      if (!row)
        throw new CollectionRefused("This collection no longer exists.");
    } else {
      const [row] = await tx
        .insert(s.collections)
        .values(values)
        .returning({ id: s.collections.id });
      id = row!.id;
    }
    for (const locale of locales) {
      const text = input.texts[locale];
      const clean = {
        title: text.title.trim(),
        slug: text.slug,
        description: text.description.trim() || null,
        seoTitle: text.seoTitle.trim() || null,
        seoDescription: text.seoDescription.trim() || null,
      };
      await tx
        .insert(s.collectionTranslations)
        .values({ collectionId: id, locale, ...clean })
        .onConflictDoUpdate({
          target: [
            s.collectionTranslations.collectionId,
            s.collectionTranslations.locale,
          ],
          set: clean,
        });
    }

    const wanted = [...new Set(input.productIds)];
    const known = wanted.length
      ? await tx
          .select({ id: s.products.id })
          .from(s.products)
          .where(inArray(s.products.id, wanted))
      : [];
    const keep = wanted.filter((productId) =>
      known.some((product) => product.id === productId),
    );
    const current = await tx
      .select({
        productId: s.collectionProducts.productId,
        sort: s.collectionProducts.sort,
      })
      .from(s.collectionProducts)
      .where(eq(s.collectionProducts.collectionId, id))
      .orderBy(asc(s.collectionProducts.sort));
    const gone = current
      .filter((row) => !keep.includes(row.productId))
      .map((row) => row.productId);
    if (gone.length)
      await tx
        .delete(s.collectionProducts)
        .where(
          and(
            eq(s.collectionProducts.collectionId, id),
            inArray(s.collectionProducts.productId, gone),
          ),
        );
    const order = [
      ...current
        .map((row) => row.productId)
        .filter((productId) => keep.includes(productId)),
      ...keep.filter(
        (productId) => !current.some((row) => row.productId === productId),
      ),
    ];
    for (const [sort, productId] of order.entries())
      await tx
        .insert(s.collectionProducts)
        .values({ collectionId: id, productId, sort })
        .onConflictDoUpdate({
          target: [
            s.collectionProducts.collectionId,
            s.collectionProducts.productId,
          ],
          set: { sort },
        });
    return { id, created: !input.id };
  });
}

/** Moves one piece a place earlier or later in the collection. */
export async function movePiece(
  db: Database,
  collectionId: string,
  productId: string,
  direction: "up" | "down",
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({ productId: s.collectionProducts.productId })
      .from(s.collectionProducts)
      .where(eq(s.collectionProducts.collectionId, collectionId))
      .orderBy(
        asc(s.collectionProducts.sort),
        asc(s.collectionProducts.productId),
      );
    const order = rows.map((row) => row.productId);
    const at = order.indexOf(productId);
    const to = direction === "up" ? at - 1 : at + 1;
    if (at < 0 || to < 0 || to >= order.length) return false;
    [order[at], order[to]] = [order[to]!, order[at]!];
    for (const [sort, id] of order.entries())
      await tx
        .update(s.collectionProducts)
        .set({ sort })
        .where(
          and(
            eq(s.collectionProducts.collectionId, collectionId),
            eq(s.collectionProducts.productId, id),
          ),
        );
    await tx
      .update(s.collections)
      .set({ updatedAt: sql`now()` })
      .where(eq(s.collections.id, collectionId));
    return true;
  });
}

export async function deleteCollection(db: Database, id: string) {
  const [row] = await db
    .delete(s.collections)
    .where(eq(s.collections.id, id))
    .returning({ code: s.collections.code });
  return row ?? null;
}
