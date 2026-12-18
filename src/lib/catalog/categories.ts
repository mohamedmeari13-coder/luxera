import "server-only";
import { asc, eq, inArray } from "drizzle-orm";
import { cache } from "react";
import { getDb } from "@/db";
import {
  categories,
  categoryTranslations,
  productCategories,
  products,
} from "@/db/schema";
import { defaultLocale, locales, type Locale } from "@/i18n/config";
import { isPublished } from "./shared";

export type Category = {
  id: string;
  code: string;
  parentId: string | null;
  sort: number;
  name: string;
  slug: string;
  description: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  /** This category's address in every language (slugs may differ by language). */
  slugs: Record<Locale, string>;
  /** Published products in this category or any category under it. */
  productCount: number;
};

/** Every active category, in menu order, named in `locale` (English where a name is missing). */
export const getCategories = cache(
  async (locale: Locale): Promise<Category[]> => {
    const db = await getDb();
    const [rows, translations, counts] = await Promise.all([
      db
        .select()
        .from(categories)
        .where(eq(categories.isActive, true))
        .orderBy(asc(categories.sort)),
      db.select().from(categoryTranslations),
      db
        .selectDistinct({
          categoryId: productCategories.categoryId,
          productId: productCategories.productId,
        })
        .from(productCategories)
        .innerJoin(products, eq(products.id, productCategories.productId))
        .where(isPublished()),
    ]);

    const direct = new Map<string, Set<string>>();
    for (const { categoryId, productId } of counts) {
      if (!direct.has(categoryId)) direct.set(categoryId, new Set());
      direct.get(categoryId)!.add(productId);
    }

    const list = rows.map((row): Category => {
      const own = translations.filter((t) => t.categoryId === row.id);
      const here =
        own.find((t) => t.locale === locale) ??
        own.find((t) => t.locale === defaultLocale) ??
        own[0];
      const slugs = Object.fromEntries(
        locales.map((code) => [
          code,
          (own.find((t) => t.locale === code) ?? here)?.slug ?? row.code,
        ]),
      ) as Record<Locale, string>;
      return {
        id: row.id,
        code: row.code,
        parentId: row.parentId,
        sort: row.sort,
        name: here?.name ?? row.code,
        slug: here?.slug ?? row.code,
        description: here?.description ?? null,
        seoTitle: here?.seoTitle ?? null,
        seoDescription: here?.seoDescription ?? null,
        slugs,
        productCount: 0,
      };
    });

    for (const category of list) {
      const ids = new Set<string>();
      for (const id of descendantIds(list, category.id))
        for (const productId of direct.get(id) ?? []) ids.add(productId);
      category.productCount = ids.size;
    }
    return list;
  },
);

/** The category and every category below it. */
export function descendantIds(list: Category[], id: string): string[] {
  const out = [id];
  for (let i = 0; i < out.length; i++) {
    for (const child of list)
      if (child.parentId === out[i] && !out.includes(child.id))
        out.push(child.id);
  }
  return out;
}

/** From the top level down to (not including) the category. */
export function ancestorsOf(list: Category[], category: Category): Category[] {
  const chain: Category[] = [];
  let parent = list.find((c) => c.id === category.parentId);
  while (parent && !chain.includes(parent)) {
    chain.unshift(parent);
    parent = list.find((c) => c.id === parent!.parentId);
  }
  return chain;
}

export function childrenOf(list: Category[], id: string | null): Category[] {
  return list.filter((c) => c.parentId === id);
}

/** Top-level categories that have something to show, for the menus. */
export async function getMenuCategories(
  locale: Locale,
): Promise<Array<Category & { children: Category[] }>> {
  const list = await getCategories(locale);
  return childrenOf(list, null)
    .filter((c) => c.productCount > 0)
    .map((c) => ({
      ...c,
      children: childrenOf(list, c.id).filter(
        (child) => child.productCount > 0,
      ),
    }));
}

/**
 * Finds a category by its address. A slug from another language finds it too, so a shopper who
 * switches language lands on the right page; the caller redirects to this language's slug.
 */
export async function findCategory(
  locale: Locale,
  slug: string,
): Promise<{ category: Category; canonicalSlug: string } | null> {
  const list = await getCategories(locale);
  const category =
    list.find((c) => c.slug === slug) ??
    list.find((c) => Object.values(c.slugs).includes(slug));
  return category ? { category, canonicalSlug: category.slug } : null;
}

/** Primary category per product, for breadcrumbs. */
export async function primaryCategoryIds(
  productIds: string[],
): Promise<Map<string, string>> {
  if (productIds.length === 0) return new Map();
  const db = await getDb();
  const rows = await db
    .select({
      productId: productCategories.productId,
      categoryId: productCategories.categoryId,
      isPrimary: productCategories.isPrimary,
    })
    .from(productCategories)
    .where(inArray(productCategories.productId, productIds));
  const out = new Map<string, string>();
  for (const row of rows)
    if (row.isPrimary || !out.has(row.productId))
      out.set(row.productId, row.categoryId);
  return out;
}
