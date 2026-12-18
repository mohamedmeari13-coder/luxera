import { and, asc, eq, gt, isNull, lte, or, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { locales, type Locale } from "@/i18n/config";

/*
 * Homepage banners: a photo, a headline and an optional line and button, in all three languages.
 * A banner shows while switched on and inside its dates; at most three show, in the panel's order.
 * The link is a page of this shop (without the language), so a banner never sends visitors away.
 */

export const BANNER_LIMITS = {
  headline: 90,
  text: 220,
  buttonLabel: 30,
  altText: 200,
  linkPath: 200,
} as const;
export const BANNERS_SHOWN = 3;

export type BannerText = {
  headline: string;
  text: string;
  buttonLabel: string;
  altText: string;
};

export class BannerRefused extends Error {
  constructor(
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = "BannerRefused";
  }
}

const languageName: Record<Locale, string> = {
  en: "English",
  ar: "Arabic",
  he: "Hebrew",
};
const LINK = /^\/[A-Za-z0-9/_-]*$/;

/** "https://luxera…/en/shop/rings?x" or "shop/rings" → "/shop/rings"; anything else → null. */
export function bannerLink(raw: string): string | null | "invalid" {
  let value = raw.trim();
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) {
    try {
      value = new URL(value).pathname;
    } catch {
      return "invalid";
    }
  }
  if (!value.startsWith("/")) value = `/${value}`;
  value = value.replace(/^\/(en|ar|he)(?=\/|$)/, "") || "/";
  value = value.replace(/\/+$/, "") || "/";
  if (value.length > BANNER_LIMITS.linkPath || !LINK.test(value))
    return "invalid";
  return value;
}

/** The banners on the homepage now, in a language. */
export async function liveBanners(db: Database, locale: Locale) {
  return db
    .select({
      id: s.banners.id,
      mediaId: s.banners.mediaId,
      linkPath: s.banners.linkPath,
      width: s.mediaFiles.width,
      height: s.mediaFiles.height,
      headline: s.bannerTranslations.headline,
      text: s.bannerTranslations.text,
      buttonLabel: s.bannerTranslations.buttonLabel,
      altText: s.bannerTranslations.altText,
    })
    .from(s.banners)
    .innerJoin(s.mediaFiles, eq(s.mediaFiles.id, s.banners.mediaId))
    .innerJoin(
      s.bannerTranslations,
      and(
        eq(s.bannerTranslations.bannerId, s.banners.id),
        eq(s.bannerTranslations.locale, locale),
      ),
    )
    .where(
      and(
        eq(s.banners.isActive, true),
        or(isNull(s.banners.startsAt), lte(s.banners.startsAt, sql`now()`)),
        or(isNull(s.banners.endsAt), gt(s.banners.endsAt, sql`now()`)),
      ),
    )
    .orderBy(asc(s.banners.sort), asc(s.banners.createdAt))
    .limit(BANNERS_SHOWN);
}

export async function adminBanners(db: Database) {
  const [rows, texts] = await Promise.all([
    db
      .select()
      .from(s.banners)
      .orderBy(asc(s.banners.sort), asc(s.banners.createdAt)),
    db.select().from(s.bannerTranslations),
  ]);
  return rows.map((row) => ({
    ...row,
    texts: Object.fromEntries(
      locales.map((locale) => {
        const text = texts.find(
          (t) => t.bannerId === row.id && t.locale === locale,
        );
        return [
          locale,
          {
            headline: text?.headline ?? "",
            text: text?.text ?? "",
            buttonLabel: text?.buttonLabel ?? "",
            altText: text?.altText ?? "",
          },
        ];
      }),
    ) as Record<Locale, BannerText>,
  }));
}

export type BannerInput = {
  id: string | null;
  mediaId: string | null;
  linkPath: string | null;
  isActive: boolean;
  startsAt: Date | null;
  endsAt: Date | null;
  sort: number;
  texts: Record<Locale, BannerText>;
};

export function bannerProblem(input: BannerInput): BannerRefused | null {
  if (!input.mediaId)
    return new BannerRefused("Add the banner's photo.", "mediaId");
  if (input.startsAt && input.endsAt && input.endsAt <= input.startsAt)
    return new BannerRefused("The end comes after the start.", "endsAt");
  for (const locale of locales) {
    const text = input.texts[locale];
    const name = languageName[locale];
    const any = Object.values(text).some((value) => value.trim());
    if (!any && !input.isActive) continue;
    if (!text.headline.trim())
      return new BannerRefused(
        input.isActive
          ? `${name}: fill in the headline. A banner on the homepage has its text in all three languages.`
          : `${name}: fill in the headline, or empty the other ${name} fields.`,
        `headline_${locale}`,
      );
    if (!text.altText.trim())
      return new BannerRefused(
        `${name}: describe the photo in a few words, for visitors who use a screen reader.`,
        `altText_${locale}`,
      );
    if (text.buttonLabel.trim() && !input.linkPath)
      return new BannerRefused(
        "A button needs a link. Fill in where it leads, or empty the button text.",
        "linkPath",
      );
    for (const key of ["headline", "text", "buttonLabel", "altText"] as const)
      if (text[key].trim().length > BANNER_LIMITS[key])
        return new BannerRefused(
          `${name}: keep it to ${BANNER_LIMITS[key]} characters.`,
          `${key}_${locale}`,
        );
  }
  return null;
}

export async function saveBanner(
  db: Database,
  input: BannerInput,
  userId: string | null,
): Promise<{ id: string; created: boolean }> {
  const problem = bannerProblem(input);
  if (problem) throw problem;
  return db.transaction(async (tx) => {
    const [media] = await tx
      .select({ id: s.mediaFiles.id })
      .from(s.mediaFiles)
      .where(eq(s.mediaFiles.id, input.mediaId!));
    if (!media)
      throw new BannerRefused(
        "The photo was not found. Upload it again.",
        "mediaId",
      );
    const values = {
      mediaId: media.id,
      linkPath: input.linkPath,
      isActive: input.isActive,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      sort: input.sort,
      updatedByUserId: userId,
      updatedAt: new Date(),
    };
    let id = input.id;
    if (id) {
      const [row] = await tx
        .update(s.banners)
        .set(values)
        .where(eq(s.banners.id, id))
        .returning({ id: s.banners.id });
      if (!row) throw new BannerRefused("This banner no longer exists.");
    } else {
      const [row] = await tx
        .insert(s.banners)
        .values(values)
        .returning({ id: s.banners.id });
      id = row!.id;
    }
    for (const locale of locales) {
      const text = input.texts[locale];
      const clean = {
        headline: text.headline.trim(),
        text: text.text.trim() || null,
        buttonLabel: text.buttonLabel.trim() || null,
        altText: text.altText.trim(),
      };
      if (!clean.headline) {
        await tx
          .delete(s.bannerTranslations)
          .where(
            and(
              eq(s.bannerTranslations.bannerId, id),
              eq(s.bannerTranslations.locale, locale),
            ),
          );
        continue;
      }
      await tx
        .insert(s.bannerTranslations)
        .values({ bannerId: id, locale, ...clean })
        .onConflictDoUpdate({
          target: [s.bannerTranslations.bannerId, s.bannerTranslations.locale],
          set: clean,
        });
    }
    return { id, created: !input.id };
  });
}

export async function deleteBanner(db: Database, id: string) {
  const [row] = await db
    .delete(s.banners)
    .where(eq(s.banners.id, id))
    .returning({ id: s.banners.id });
  return row ?? null;
}
