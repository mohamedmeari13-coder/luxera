import "server-only";
import type { Metadata } from "next";
import {
  defaultLocale,
  htmlLang,
  locales,
  ogLocale,
  type Locale,
} from "@/i18n/config";
import { localizePath } from "@/i18n/negotiate";
import { env } from "@/lib/env";

/**
 * Canonical and hreflang links for a page that exists in every language. `path` is the page's
 * address without the language, e.g. "/c/rings". Each language version names itself as canonical
 * and lists the others; English is the x-default.
 */
export function pageAlternates(
  locale: Locale,
  path: string,
  /** The languages the page exists in, when not all of them (an article written in two). */
  only: readonly Locale[] = locales,
): NonNullable<Metadata["alternates"]> {
  const base = env().APP_URL;
  const languages: Record<string, string> = {};
  for (const code of only)
    languages[htmlLang[code]] = `${base}${localizePath(code, path)}`;
  const fallback = only.includes(defaultLocale) ? defaultLocale : only[0];
  if (fallback)
    languages["x-default"] = `${base}${localizePath(fallback, path)}`;
  return { canonical: `${base}${localizePath(locale, path)}`, languages };
}

export function openGraphLocale(locale: Locale) {
  return {
    locale: ogLocale[locale],
    alternateLocale: locales
      .filter((code) => code !== locale)
      .map((code) => ogLocale[code]),
  };
}

export function siteUrl(): URL {
  return new URL(env().APP_URL);
}

/**
 * Canonical and hreflang links for a page whose address differs by language (a product or category
 * slug). `paths` holds each language's path without the language prefix.
 */
export function localizedAlternates(
  locale: Locale,
  paths: Record<Locale, string>,
): NonNullable<Metadata["alternates"]> {
  const base = env().APP_URL;
  const languages: Record<string, string> = {};
  for (const code of locales)
    languages[htmlLang[code]] = `${base}${localizePath(code, paths[code])}`;
  languages["x-default"] =
    `${base}${localizePath(defaultLocale, paths[defaultLocale])}`;
  return {
    canonical: `${base}${localizePath(locale, paths[locale])}`,
    languages,
  };
}

/** Plain text for a meta description: one line, at most about 155 characters, cut at a word. */
export function metaDescription(
  text: string | null | undefined,
): string | undefined {
  const clean = (text ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return undefined;
  if (clean.length <= 155) return clean;
  const cut = clean.slice(0, 154);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 120))}…`;
}
