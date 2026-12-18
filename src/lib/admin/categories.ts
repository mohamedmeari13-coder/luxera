import { and, asc, eq, ne, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { locales, type Locale } from "@/i18n/config";
import { auditStaff } from "@/lib/audit";
import { CatalogRefused, slugify } from "./products";

/*
 * The shop's categories: a tree two levels deep is the usual (Jewellery → Rings), names and web
 * addresses in each language. A category with pieces or sub-categories is hidden rather than deleted.
 */

export type CategoryText = {
  name: string;
  slug: string;
  description: string;
  seoTitle: string;
  seoDescription: string;
};

export type CategoryListing = {
  id: string;
  code: string;
  parentId: string | null;
  sort: number;
  isActive: boolean;
  texts: Partial<Record<Locale, typeof s.categoryTranslations.$inferSelect>>;
  products: number;
  children: number;
};

export async function listCategories(db: Database): Promise<CategoryListing[]> {
  const [rows, texts, counts] = await Promise.all([
    db
      .select()
      .from(s.categories)
      .orderBy(asc(s.categories.sort), asc(s.categories.code)),
    db.select().from(s.categoryTranslations),
    db
      .select({
        categoryId: s.productCategories.categoryId,
        n: sql<number>`count(*)::int`,
      })
      .from(s.productCategories)
      .groupBy(s.productCategories.categoryId),
  ]);
  return rows.map((row) => ({
    id: row.id,
    code: row.code,
    parentId: row.parentId,
    sort: row.sort,
    isActive: row.isActive,
    texts: Object.fromEntries(
      texts
        .filter((text) => text.categoryId === row.id)
        .map((text) => [text.locale, text]),
    ),
    products: counts.find((count) => count.categoryId === row.id)?.n ?? 0,
    children: rows.filter((other) => other.parentId === row.id).length,
  }));
}

/** Parents first, each followed by its children: the order of the shop's menu. */
export function treeOrder(list: CategoryListing[]): CategoryListing[] {
  const out: CategoryListing[] = [];
  const visit = (parentId: string | null, depth: number) => {
    if (depth > 5) return;
    for (const category of list.filter((row) => row.parentId === parentId)) {
      out.push(category);
      visit(category.id, depth + 1);
    }
  };
  visit(null, 0);
  // Anything left out by a broken parent link still shows.
  for (const category of list) if (!out.includes(category)) out.push(category);
  return out;
}

export async function saveCategory(
  db: Database,
  categoryId: string | null,
  input: {
    code: string;
    parentId: string | null;
    sort: number;
    isActive: boolean;
    texts: Partial<Record<Locale, CategoryText>>;
  },
  actorUserId: string,
): Promise<string> {
  const code = input.code.trim().toLowerCase();
  if (!/^[a-z][a-z0-9_]{1,39}$/.test(code))
    throw new CatalogRefused(
      "The category code uses lowercase letters, numbers and underscores, starting with a letter.",
    );
  if (!Number.isInteger(input.sort) || input.sort < 0 || input.sort > 10_000)
    throw new CatalogRefused("The position is a whole number, 0 or more.");
  const english = input.texts.en;
  if (!english?.name.trim())
    throw new CatalogRefused("The English name is required.");
  const all = await listCategories(db);
  if (all.some((row) => row.code === code && row.id !== categoryId))
    throw new CatalogRefused(`Another category already uses the code ${code}.`);
  if (input.parentId) {
    if (input.parentId === categoryId)
      throw new CatalogRefused("A category cannot sit inside itself.");
    // Walking up from the new parent must not reach this category.
    let cursor = all.find((row) => row.id === input.parentId);
    if (!cursor)
      throw new CatalogRefused("The parent category no longer exists.");
    for (let steps = 0; cursor && steps < 10; steps++) {
      if (cursor.id === categoryId)
        throw new CatalogRefused(
          "A category cannot sit inside one of its own sub-categories.",
        );
      cursor = all.find((row) => row.id === cursor!.parentId);
    }
  }
  const rows: Array<typeof s.categoryTranslations.$inferInsert> = [];
  for (const locale of locales) {
    const text = input.texts[locale];
    if (!text?.name.trim()) continue;
    const slug = slugify(
      text.slug || (locale === "en" ? text.name : english.slug || english.name),
    );
    if (!slug)
      throw new CatalogRefused(
        "Web addresses use lowercase Latin letters, numbers and dashes.",
      );
    const [taken] = await db
      .select({ id: s.categoryTranslations.categoryId })
      .from(s.categoryTranslations)
      .where(
        and(
          eq(s.categoryTranslations.locale, locale),
          eq(s.categoryTranslations.slug, slug),
          categoryId
            ? ne(s.categoryTranslations.categoryId, categoryId)
            : undefined,
        ),
      );
    if (taken)
      throw new CatalogRefused(
        `Another category already uses the web address "${slug}" in this language.`,
      );
    rows.push({
      categoryId: "",
      locale,
      name: text.name.trim().slice(0, 80),
      slug,
      description: text.description.trim().slice(0, 2000) || null,
      seoTitle: text.seoTitle.trim().slice(0, 70) || null,
      seoDescription: text.seoDescription.trim().slice(0, 170) || null,
    });
  }
  const id = await db.transaction(async (tx) => {
    let saved = categoryId;
    if (saved) {
      const [row] = await tx
        .update(s.categories)
        .set({
          code,
          parentId: input.parentId,
          sort: input.sort,
          isActive: input.isActive,
          updatedAt: sql`now()`,
        })
        .where(eq(s.categories.id, saved))
        .returning({ id: s.categories.id });
      if (!row) throw new CatalogRefused("This category no longer exists.");
    } else {
      const [row] = await tx
        .insert(s.categories)
        .values({
          code,
          parentId: input.parentId,
          sort: input.sort,
          isActive: input.isActive,
        })
        .returning({ id: s.categories.id });
      saved = row!.id;
    }
    await tx
      .delete(s.categoryTranslations)
      .where(eq(s.categoryTranslations.categoryId, saved));
    await tx
      .insert(s.categoryTranslations)
      .values(rows.map((row) => ({ ...row, categoryId: saved! })));
    return saved;
  });
  await auditStaff(db, {
    action: categoryId ? "category.changed" : "category.created",
    actorUserId,
    entityType: "category",
    entityId: id,
    after: {
      code,
      parentId: input.parentId,
      isActive: input.isActive,
      names: Object.fromEntries(rows.map((row) => [row.locale, row.name])),
    },
  });
  return id;
}

export async function deleteCategory(
  db: Database,
  categoryId: string,
  actorUserId: string,
): Promise<void> {
  const category = (await listCategories(db)).find(
    (row) => row.id === categoryId,
  );
  if (!category) return;
  if (category.products > 0 || category.children > 0)
    throw new CatalogRefused(
      "This category still has pieces or sub-categories. Move them first, or hide the category instead.",
    );
  await db.delete(s.categories).where(eq(s.categories.id, categoryId));
  await auditStaff(db, {
    action: "category.deleted",
    actorUserId,
    entityType: "category",
    entityId: categoryId,
    before: { code: category.code, name: category.texts.en?.name },
  });
}
