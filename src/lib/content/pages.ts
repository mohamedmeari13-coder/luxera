import { and, eq, isNotNull } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { locales, type Locale } from "@/i18n/config";

/*
 * The store's policy pages (terms, privacy, shipping, returns, cookies). Their text is the owner's,
 * written in the admin panel in all three languages; a page appears in the shop and its footer only
 * once published. The body is plain text: a blank line starts a paragraph, "## " a heading and
 * "- " a list item, so no HTML from the panel ever reaches the page.
 */

export type StorePageKind = (typeof s.storePageKinds)[number];

export const isStorePageKind = (value: string): value is StorePageKind =>
  (s.storePageKinds as readonly string[]).includes(value);

/** The pages listed as policies (About has its own address and place in the footer). */
export const isPolicyKind = (value: string): value is StorePageKind =>
  isStorePageKind(value) && value !== "about";

export type PageBlock =
  | { kind: "heading"; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "list"; items: string[] };

/** Splits a page's text into headings, paragraphs and lists. */
export function pageBlocks(body: string): PageBlock[] {
  const blocks: PageBlock[] = [];
  for (const chunk of body.replace(/\r\n?/g, "\n").split(/\n\s*\n/)) {
    const lines = chunk
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    let paragraph: string[] = [];
    let list: string[] = [];
    const flush = () => {
      if (paragraph.length)
        blocks.push({ kind: "paragraph", text: paragraph.join(" ") });
      if (list.length) blocks.push({ kind: "list", items: list });
      paragraph = [];
      list = [];
    };
    for (const line of lines) {
      if (line.startsWith("## ")) {
        flush();
        blocks.push({ kind: "heading", text: line.slice(3).trim() });
      } else if (/^[-•]\s+/.test(line)) {
        if (paragraph.length) {
          blocks.push({ kind: "paragraph", text: paragraph.join(" ") });
          paragraph = [];
        }
        list.push(line.replace(/^[-•]\s+/, ""));
      } else {
        if (list.length) {
          blocks.push({ kind: "list", items: list });
          list = [];
        }
        paragraph.push(line);
      }
    }
    flush();
  }
  return blocks;
}

/** Published pages in one language, in the order the shop lists them. */
export async function publishedPages(
  db: Database,
  locale: Locale,
): Promise<Array<{ kind: StorePageKind; title: string }>> {
  const rows = await db
    .select({ kind: s.storePages.kind, title: s.storePages.title })
    .from(s.storePages)
    .where(
      and(eq(s.storePages.locale, locale), isNotNull(s.storePages.publishedAt)),
    );
  return s.storePageKinds
    .map((kind) => rows.find((row) => row.kind === kind))
    .filter((row): row is NonNullable<typeof row> => Boolean(row));
}

export async function publishedPage(
  db: Database,
  kind: StorePageKind,
  locale: Locale,
) {
  const [row] = await db
    .select()
    .from(s.storePages)
    .where(
      and(
        eq(s.storePages.kind, kind),
        eq(s.storePages.locale, locale),
        isNotNull(s.storePages.publishedAt),
      ),
    );
  return row ?? null;
}

/** Every page with its text per language, for the admin panel. */
export async function allPages(db: Database) {
  const rows = await db.select().from(s.storePages);
  return s.storePageKinds.map((kind) => {
    const texts = Object.fromEntries(
      locales.map((locale) => [
        locale,
        rows.find((row) => row.kind === kind && row.locale === locale) ?? null,
      ]),
    ) as Record<Locale, (typeof rows)[number] | null>;
    const published = locales.every((locale) => texts[locale]?.publishedAt);
    return { kind, texts, published };
  });
}

export class PageRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PageRefused";
  }
}

/**
 * Saves a page's text in all three languages. Saving a published page keeps it published, with the
 * new text. Publishing needs a title and text in every language.
 */
export async function savePage(
  db: Database,
  kind: StorePageKind,
  texts: Record<Locale, { title: string; body: string }>,
  publish: boolean,
  userId: string | null,
): Promise<{
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}> {
  for (const locale of locales) {
    const text = texts[locale];
    const empty = !text.title.trim() || !text.body.trim();
    if (publish && empty)
      throw new PageRefused(
        "A page is published only with a title and text in English, Arabic and Hebrew.",
      );
  }
  return db.transaction(async (tx) => {
    const before = await tx
      .select()
      .from(s.storePages)
      .where(eq(s.storePages.kind, kind));
    const now = new Date();
    for (const locale of locales) {
      const text = texts[locale];
      const title = text.title.trim();
      const body = text.body.trim();
      if (!title || !body) {
        await tx
          .delete(s.storePages)
          .where(
            and(eq(s.storePages.kind, kind), eq(s.storePages.locale, locale)),
          );
        continue;
      }
      const values = {
        title,
        body,
        publishedAt: publish
          ? (before.find((row) => row.locale === locale)?.publishedAt ?? now)
          : null,
        updatedByUserId: userId,
        updatedAt: now,
      };
      await tx
        .insert(s.storePages)
        .values({ kind, locale, ...values })
        .onConflictDoUpdate({
          target: [s.storePages.kind, s.storePages.locale],
          set: values,
        });
    }
    const summary = (
      rows: Array<{ locale: string; title: string; publishedAt: Date | null }>,
    ) =>
      Object.fromEntries(
        rows.map((row) => [
          row.locale,
          { title: row.title, published: Boolean(row.publishedAt) },
        ]),
      );
    const after = await tx
      .select()
      .from(s.storePages)
      .where(eq(s.storePages.kind, kind));
    return { before: summary(before), after: summary(after) };
  });
}
