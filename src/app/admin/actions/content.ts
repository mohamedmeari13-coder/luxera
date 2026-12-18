"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { locales, type Locale } from "@/i18n/config";
import {
  CollectionRefused,
  deleteCollection,
  movePiece,
  saveCollection,
  withSlugs,
  type CollectionInput,
} from "@/lib/admin/collections";
import { AdminRefused, guarded } from "@/lib/admin/guard";
import { flag, israelTime, list, text, wholeNumber } from "@/lib/admin/parse";
import { slugify } from "@/lib/admin/products";
import { auditStaff } from "@/lib/audit";
import {
  ArticleRefused,
  deleteArticle,
  isArticleKind,
  saveArticle,
  type ArticleInput,
  type ArticleText,
} from "@/lib/content/articles";
import {
  FaqRefused,
  deleteFaq,
  isFaqTopic,
  saveFaq,
  type FaqInput,
} from "@/lib/content/faq";
import { PageRefused, isStorePageKind, savePage } from "@/lib/content/pages";
import type { FormState } from "@/lib/forms";

export async function storePageAction(
  kind: string,
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  const texts = Object.fromEntries(
    locales.map((locale) => [
      locale,
      {
        title: text(formData, `title_${locale}`),
        body: String(formData.get(`body_${locale}`) ?? "").trim(),
      },
    ]),
  ) as Parameters<typeof savePage>[2];
  const values = Object.fromEntries(
    locales.flatMap((locale) => [
      [`title_${locale}`, texts[locale].title],
      [`body_${locale}`, texts[locale].body],
    ]),
  );
  const publish = flag(formData, "publish");
  return guarded("content.edit", async (member) => {
    if (!isStorePageKind(kind)) throw new PageRefused("Unknown page.");
    const db = await getDb();
    try {
      const change = await savePage(db, kind, texts, publish, member.id);
      await auditStaff(db, {
        action: "store_page.saved",
        actorUserId: member.id,
        entityType: "store_page",
        entityId: kind,
        before: change.before,
        after: change.after,
      });
    } catch (error) {
      if (error instanceof PageRefused)
        return { status: "error", message: error.message, values };
      throw error;
    }
    return publish
      ? "Saved and published: the page is in the shop's footer in all three languages."
      : "Saved. Not shown in the shop until it is published.";
  });
}

// ---------------------------------------------------------------- articles

const articleFields = [
  "title",
  "excerpt",
  "body",
  "seoTitle",
  "seoDescription",
] as const;

function articleTexts(formData: FormData) {
  return Object.fromEntries(
    locales.map((locale) => [
      locale,
      Object.fromEntries(
        articleFields.map((key) => [
          key,
          key === "body"
            ? String(formData.get(`body_${locale}`) ?? "").trim()
            : text(formData, `${key}_${locale}`),
        ]),
      ),
    ]),
  ) as Record<Locale, ArticleText>;
}

function formValues(formData: FormData): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [key, value] of formData.entries())
    if (typeof value === "string" && !key.startsWith("$")) values[key] = value;
  return values;
}

const refusedForm = (
  error: { message: string; field?: string },
  formData: FormData,
): FormState => ({
  status: "error",
  message: error.message,
  fields: error.field ? { [error.field]: error.message } : undefined,
  values: formValues(formData),
});

export async function saveArticleAction(
  id: string | null,
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  const kind = text(formData, "kind");
  const texts = articleTexts(formData);
  const slugInput = text(formData, "slug").toLowerCase();
  const input: ArticleInput = {
    id,
    kind: isArticleKind(kind) ? kind : "journal",
    slug:
      slugInput || slugify(texts.en.title || texts.ar.title || texts.he.title),
    coverMediaId: /^[0-9a-f-]{36}$/i.test(text(formData, "coverMediaId"))
      ? text(formData, "coverMediaId")
      : null,
    texts,
    publish: flag(formData, "publish"),
  };
  return guarded("content.edit", async (member) => {
    const db = await getDb();
    try {
      const saved = await saveArticle(db, input, member.id);
      await auditStaff(db, {
        action: saved.created ? "article.created" : "article.saved",
        actorUserId: member.id,
        entityType: "article",
        entityId: saved.id,
        after: {
          kind: input.kind,
          slug: input.slug,
          published: input.publish,
          languages: saved.languages,
        },
      });
      if (saved.created)
        redirect(`/admin/content/articles/${saved.id}?saved=1`);
    } catch (error) {
      if (error instanceof ArticleRefused) return refusedForm(error, formData);
      throw error;
    }
    return input.publish
      ? "Saved and published: the article is in the shop in each language it is written in."
      : "Saved. Not shown in the shop until it is published.";
  });
}

export async function deleteArticleAction(
  id: string,
  _state: FormState,
  _formData: FormData,
): Promise<FormState> {
  return guarded("content.edit", async (member) => {
    const db = await getDb();
    const gone = await deleteArticle(db, id);
    if (gone)
      await auditStaff(db, {
        action: "article.deleted",
        actorUserId: member.id,
        entityType: "article",
        entityId: id,
        before: { slug: gone.slug },
      });
    redirect("/admin/content/articles");
  });
}

// ---------------------------------------------------------------- questions and answers

export async function saveFaqAction(
  id: string | null,
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  const topic = text(formData, "topic");
  return guarded("content.edit", async (member) => {
    const sort = wholeNumber(formData, "sort", "the position", {
      optional: true,
    });
    const input: FaqInput = {
      id,
      topic: isFaqTopic(topic) ? topic : "other",
      sort: sort ?? 0,
      publish: flag(formData, "publish"),
      texts: Object.fromEntries(
        locales.map((locale) => [
          locale,
          {
            question: text(formData, `question_${locale}`),
            answer: String(formData.get(`answer_${locale}`) ?? "").trim(),
          },
        ]),
      ) as FaqInput["texts"],
    };
    const db = await getDb();
    try {
      const saved = await saveFaq(db, input);
      await auditStaff(db, {
        action: saved.created ? "faq.created" : "faq.saved",
        actorUserId: member.id,
        entityType: "faq",
        entityId: saved.id,
        after: {
          topic: input.topic,
          published: input.publish,
          languages: saved.languages,
        },
      });
      return {
        status: "done",
        message: saved.created
          ? input.publish
            ? "Added and published."
            : "Added. Not shown until it is published."
          : "Saved.",
      };
    } catch (error) {
      if (error instanceof FaqRefused) return refusedForm(error, formData);
      throw error;
    }
  });
}

export async function deleteFaqAction(
  id: string,
  _state: FormState,
  _formData: FormData,
): Promise<FormState> {
  return guarded("content.edit", async (member) => {
    const db = await getDb();
    const gone = await deleteFaq(db, id);
    if (gone)
      await auditStaff(db, {
        action: "faq.deleted",
        actorUserId: member.id,
        entityType: "faq",
        entityId: id,
      });
    return "Deleted.";
  });
}

// ---------------------------------------------------------------- collections

const collectionFields = [
  "title",
  "slug",
  "description",
  "seoTitle",
  "seoDescription",
] as const;

export async function saveCollectionAction(
  id: string | null,
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  return guarded("content.edit", async (member) => {
    try {
      const texts = withSlugs(
        Object.fromEntries(
          locales.map((locale) => [
            locale,
            Object.fromEntries(
              collectionFields.map((key) => [
                key,
                text(formData, `${key}_${locale}`),
              ]),
            ),
          ]),
        ) as CollectionInput["texts"],
      );
      const input: CollectionInput = {
        id,
        code: text(formData, "code").toLowerCase(),
        isActive: flag(formData, "isActive"),
        isFeatured: flag(formData, "isFeatured"),
        startsAt: israelTime(text(formData, "startsAt"), "Start"),
        endsAt: israelTime(text(formData, "endsAt"), "End"),
        sort:
          wholeNumber(formData, "sort", "the position", { optional: true }) ??
          0,
        texts,
        productIds: list(formData, "productIds"),
      };
      const db = await getDb();
      const saved = await saveCollection(db, input);
      await auditStaff(db, {
        action: saved.created ? "collection.created" : "collection.saved",
        actorUserId: member.id,
        entityType: "collection",
        entityId: saved.id,
        after: {
          code: input.code,
          active: input.isActive,
          featured: input.isFeatured,
          pieces: input.productIds.length,
        },
      });
      if (saved.created)
        redirect(`/admin/content/collections/${saved.id}?saved=1`);
      return input.isActive
        ? "Saved. The collection is in the shop."
        : "Saved. Not shown in the shop until it is switched on.";
    } catch (error) {
      if (error instanceof CollectionRefused || error instanceof AdminRefused)
        return refusedForm(error as CollectionRefused, formData);
      throw error;
    }
  });
}

export async function movePieceAction(
  collectionId: string,
  productId: string,
  direction: "up" | "down",
  _state: FormState,
  _formData: FormData,
): Promise<FormState> {
  return guarded("content.edit", async () => {
    await movePiece(await getDb(), collectionId, productId, direction);
    return { status: "idle" };
  });
}

export async function deleteCollectionAction(
  id: string,
  _state: FormState,
  _formData: FormData,
): Promise<FormState> {
  return guarded("content.edit", async (member) => {
    const db = await getDb();
    const gone = await deleteCollection(db, id);
    if (gone)
      await auditStaff(db, {
        action: "collection.deleted",
        actorUserId: member.id,
        entityType: "collection",
        entityId: id,
        before: { code: gone.code },
      });
    redirect("/admin/content/collections");
  });
}
