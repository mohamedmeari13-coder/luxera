import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { at, createdAt, id, inList, localeCheck, updatedAt } from "./_shared";
import { mediaFiles } from "./catalog";
import { users } from "./identity";

/**
 * The store's own pages: the policies (whose wording is the owner's and their lawyer's: none is
 * written for them) and the About page.
 */
export const storePageKinds = [
  "terms",
  "privacy",
  "shipping",
  "returns",
  "cookies",
  "about",
] as const;

/**
 * One row per page and language. A page is shown in the shop only once it is published, and it can
 * only be published with its text in all three languages, so no language falls back to another.
 */
export const storePages = pgTable(
  "store_pages",
  {
    kind: text("kind", { enum: storePageKinds }).notNull(),
    locale: text("locale").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    publishedAt: at("published_at"),
    updatedByUserId: uuid("updated_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.kind, t.locale] }),
    check("store_pages_kind_check", inList("kind", storePageKinds)),
    check("store_pages_locale_check", localeCheck()),
    check(
      "store_pages_lengths",
      sql`char_length(title) BETWEEN 1 AND 120 AND char_length(body) BETWEEN 1 AND 60000`,
    ),
  ],
);

// ---------------------------------------------------------------- articles

/** The journal (stories, new pieces) and guides (sizes, materials, care, styling). */
export const articleKinds = ["journal", "guide"] as const;

/**
 * An article. It shows in a language once it has text in that language and is published; it can
 * exist in fewer than three languages (each language lists only what it has).
 */
export const articles = pgTable(
  "articles",
  {
    id: id(),
    kind: text("kind", { enum: articleKinds }).notNull(),
    /** One address in every language (addresses are Latin throughout the shop). */
    slug: text("slug").notNull(),
    coverMediaId: uuid("cover_media_id").references(() => mediaFiles.id, {
      onDelete: "set null",
    }),
    publishedAt: at("published_at"),
    updatedByUserId: uuid("updated_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("articles_kind_check", inList("kind", articleKinds)),
    check("articles_slug_format", sql`slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    uniqueIndex("articles_slug_key").on(t.slug),
    index("articles_kind_published_idx").on(t.kind, t.publishedAt),
  ],
);

export const articleTranslations = pgTable(
  "article_translations",
  {
    articleId: uuid("article_id")
      .notNull()
      .references(() => articles.id, { onDelete: "cascade" }),
    locale: text("locale").notNull(),
    title: text("title").notNull(),
    excerpt: text("excerpt"),
    body: text("body").notNull(),
    seoTitle: text("seo_title"),
    seoDescription: text("seo_description"),
  },
  (t) => [
    primaryKey({ columns: [t.articleId, t.locale] }),
    check("article_translations_locale_check", localeCheck()),
    check(
      "article_translations_lengths",
      sql`char_length(title) BETWEEN 1 AND 160 AND char_length(body) BETWEEN 1 AND 60000`,
    ),
  ],
);

// ---------------------------------------------------------------- questions and answers

export const faqTopics = [
  "orders",
  "delivery",
  "returns",
  "payment",
  "care",
  "other",
] as const;

export const faqItems = pgTable(
  "faq_items",
  {
    id: id(),
    topic: text("topic", { enum: faqTopics }).notNull().default("other"),
    sort: integer("sort").notNull().default(0),
    isPublished: boolean("is_published").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("faq_items_topic_check", inList("topic", faqTopics)),
    index("faq_items_sort_idx").on(t.topic, t.sort),
  ],
);

/** A question shows in a language only when it has that language's text. */
export const faqTranslations = pgTable(
  "faq_translations",
  {
    faqId: uuid("faq_id")
      .notNull()
      .references(() => faqItems.id, { onDelete: "cascade" }),
    locale: text("locale").notNull(),
    question: text("question").notNull(),
    answer: text("answer").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.faqId, t.locale] }),
    check("faq_translations_locale_check", localeCheck()),
    check(
      "faq_translations_lengths",
      sql`char_length(question) BETWEEN 1 AND 300 AND char_length(answer) BETWEEN 1 AND 4000`,
    ),
  ],
);

// ---------------------------------------------------------------- homepage banners

/** Pictures with a line of text and a link, shown on the homepage while switched on and in dates. */
export const banners = pgTable(
  "banners",
  {
    id: id(),
    mediaId: uuid("media_id")
      .notNull()
      .references(() => mediaFiles.id, { onDelete: "restrict" }),
    /** A path in the shop without the language, e.g. "/shop/rings". */
    linkPath: text("link_path"),
    isActive: boolean("is_active").notNull().default(false),
    startsAt: at("starts_at"),
    endsAt: at("ends_at"),
    sort: integer("sort").notNull().default(0),
    updatedByUserId: uuid("updated_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  () => [
    check(
      "banners_link_path_check",
      sql`link_path IS NULL OR link_path ~ '^/[A-Za-z0-9/_-]*$'`,
    ),
    check(
      "banners_dates_check",
      sql`starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at`,
    ),
  ],
);

export const bannerTranslations = pgTable(
  "banner_translations",
  {
    bannerId: uuid("banner_id")
      .notNull()
      .references(() => banners.id, { onDelete: "cascade" }),
    locale: text("locale").notNull(),
    headline: text("headline").notNull(),
    text: text("text"),
    buttonLabel: text("button_label"),
    /** Read aloud in place of the picture. */
    altText: text("alt_text").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.bannerId, t.locale] }),
    check("banner_translations_locale_check", localeCheck()),
  ],
);

// ---------------------------------------------------------------- contact form

export const contactTopics = ["order", "product", "returns", "other"] as const;
export const contactStatuses = ["new", "answered", "closed"] as const;

/** Messages sent from the Contact page; read and answered from the panel. */
export const contactMessages = pgTable(
  "contact_messages",
  {
    id: id(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    phone: text("phone"),
    orderNumber: text("order_number"),
    topic: text("topic", { enum: contactTopics }).notNull(),
    message: text("message").notNull(),
    locale: text("locale").notNull(),
    status: text("status", { enum: contactStatuses }).notNull().default("new"),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    handledByUserId: uuid("handled_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    handledAt: at("handled_at"),
    createdAt: createdAt(),
  },
  (t) => [
    check("contact_messages_topic_check", inList("topic", contactTopics)),
    check("contact_messages_status_check", inList("status", contactStatuses)),
    check("contact_messages_locale_check", localeCheck()),
    check(
      "contact_messages_lengths",
      sql`char_length(name) BETWEEN 1 AND 100 AND char_length(message) BETWEEN 1 AND 4000`,
    ),
    index("contact_messages_status_idx").on(t.status, t.createdAt),
  ],
);
