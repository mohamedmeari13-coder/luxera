import { and, asc, eq } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { locales, type Locale } from "@/i18n/config";

/*
 * Questions and answers for the FAQ page, grouped by topic. A question shows in each language it
 * has text in, once published. Answers use the store's plain text format (see pages.ts).
 */

export type FaqTopic = (typeof s.faqTopics)[number];

export const isFaqTopic = (value: string): value is FaqTopic =>
  (s.faqTopics as readonly string[]).includes(value);

export const FAQ_LIMITS = { question: 300, answer: 4000 } as const;

export class FaqRefused extends Error {
  constructor(
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = "FaqRefused";
  }
}

const languageName: Record<Locale, string> = {
  en: "English",
  ar: "Arabic",
  he: "Hebrew",
};

/** Published questions in a language, by topic in the panel's order. */
export async function publishedFaq(db: Database, locale: Locale) {
  const rows = await db
    .select({
      id: s.faqItems.id,
      topic: s.faqItems.topic,
      question: s.faqTranslations.question,
      answer: s.faqTranslations.answer,
    })
    .from(s.faqItems)
    .innerJoin(
      s.faqTranslations,
      and(
        eq(s.faqTranslations.faqId, s.faqItems.id),
        eq(s.faqTranslations.locale, locale),
      ),
    )
    .where(eq(s.faqItems.isPublished, true))
    .orderBy(asc(s.faqItems.sort), asc(s.faqItems.createdAt));
  return s.faqTopics
    .map((topic) => ({
      topic,
      items: rows.filter((row) => row.topic === topic),
    }))
    .filter((group) => group.items.length > 0);
}

export type FaqText = { question: string; answer: string };

export async function adminFaq(db: Database) {
  const [items, texts] = await Promise.all([
    db
      .select()
      .from(s.faqItems)
      .orderBy(asc(s.faqItems.sort), asc(s.faqItems.createdAt)),
    db.select().from(s.faqTranslations),
  ]);
  return items.map((item) => ({
    ...item,
    texts: Object.fromEntries(
      locales.map((locale) => {
        const row = texts.find(
          (text) => text.faqId === item.id && text.locale === locale,
        );
        return [
          locale,
          { question: row?.question ?? "", answer: row?.answer ?? "" },
        ];
      }),
    ) as Record<Locale, FaqText>,
  }));
}

export type FaqInput = {
  id: string | null;
  topic: FaqTopic;
  sort: number;
  publish: boolean;
  texts: Record<Locale, FaqText>;
};

export function faqProblem(input: FaqInput): FaqRefused | null {
  let written = 0;
  for (const locale of locales) {
    const { question, answer } = input.texts[locale];
    const name = languageName[locale];
    if (!question.trim() && !answer.trim()) continue;
    if (!question.trim())
      return new FaqRefused(
        `${name}: fill in the question, or empty the answer.`,
        `question_${locale}`,
      );
    if (!answer.trim())
      return new FaqRefused(
        `${name}: fill in the answer, or empty the question.`,
        `answer_${locale}`,
      );
    if (question.trim().length > FAQ_LIMITS.question)
      return new FaqRefused(
        `${name}: the question is longer than ${FAQ_LIMITS.question} characters.`,
        `question_${locale}`,
      );
    if (answer.trim().length > FAQ_LIMITS.answer)
      return new FaqRefused(
        `${name}: the answer is longer than ${FAQ_LIMITS.answer.toLocaleString("en")} characters.`,
        `answer_${locale}`,
      );
    written += 1;
  }
  if (written === 0)
    return new FaqRefused(
      "Write the question and its answer in at least one language.",
      "question_en",
    );
  return null;
}

export async function saveFaq(
  db: Database,
  input: FaqInput,
): Promise<{ id: string; created: boolean; languages: Locale[] }> {
  const problem = faqProblem(input);
  if (problem) throw problem;
  return db.transaction(async (tx) => {
    let id = input.id;
    const values = {
      topic: input.topic,
      sort: input.sort,
      isPublished: input.publish,
      updatedAt: new Date(),
    };
    if (id) {
      const [row] = await tx
        .update(s.faqItems)
        .set(values)
        .where(eq(s.faqItems.id, id))
        .returning({ id: s.faqItems.id });
      if (!row) throw new FaqRefused("This question no longer exists.");
    } else {
      const [row] = await tx
        .insert(s.faqItems)
        .values(values)
        .returning({ id: s.faqItems.id });
      id = row!.id;
    }
    const languages: Locale[] = [];
    for (const locale of locales) {
      const question = input.texts[locale].question.trim();
      const answer = input.texts[locale].answer.replace(/\r\n?/g, "\n").trim();
      if (!question) {
        await tx
          .delete(s.faqTranslations)
          .where(
            and(
              eq(s.faqTranslations.faqId, id),
              eq(s.faqTranslations.locale, locale),
            ),
          );
        continue;
      }
      languages.push(locale);
      await tx
        .insert(s.faqTranslations)
        .values({ faqId: id, locale, question, answer })
        .onConflictDoUpdate({
          target: [s.faqTranslations.faqId, s.faqTranslations.locale],
          set: { question, answer },
        });
    }
    return { id, created: !input.id, languages };
  });
}

export async function deleteFaq(db: Database, id: string) {
  const [row] = await db
    .delete(s.faqItems)
    .where(eq(s.faqItems.id, id))
    .returning({ id: s.faqItems.id });
  return row ?? null;
}
