import { eq } from "drizzle-orm";
import { cache } from "react";
import { z } from "zod";
import { getDb } from "@/db";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";

/*
 * Search and sharing settings: the codes Google Search Console and Bing Webmaster Tools give to
 * prove the site is the owner's, and the store's social profiles (named to search engines as the
 * same business). Nothing here is secret: the codes are printed in every page's head.
 */

export const SEARCH_KEY = "seo.site";

const code = z
  .string()
  .regex(/^[A-Za-z0-9_-]{10,100}$/)
  .nullable();

export const searchSettingsSchema = z.object({
  googleVerification: code,
  bingVerification: code,
  profiles: z.array(z.url({ protocol: /^https$/ })).max(8),
});

export type SearchSettings = z.infer<typeof searchSettingsSchema>;

export const searchSettingsEmpty: SearchSettings = {
  googleVerification: null,
  bingVerification: null,
  profiles: [],
};

export async function readSearchSettings(
  db: Database,
): Promise<SearchSettings> {
  const [row] = await db
    .select({ value: s.systemSettings.value })
    .from(s.systemSettings)
    .where(eq(s.systemSettings.key, SEARCH_KEY));
  const parsed = searchSettingsSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : searchSettingsEmpty;
}

export const getSearchSettings = cache(async () =>
  readSearchSettings(await getDb()),
);

/**
 * The code from what the owner pasted: either the code itself or the whole tag the tool shows,
 * e.g. <meta name="google-site-verification" content="abc…" />. Null when nothing usable is there.
 */
export function verificationCode(pasted: string): string | null | "invalid" {
  const text = pasted.trim();
  if (!text) return null;
  const fromTag = /content\s*=\s*["']([^"']+)["']/i.exec(text)?.[1] ?? text;
  return /^[A-Za-z0-9_-]{10,100}$/.test(fromTag.trim())
    ? fromTag.trim()
    : "invalid";
}
