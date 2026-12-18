import { defaultLocale, isLocale, locales, type Locale } from "./config";

/**
 * Picks the visitor's language: a remembered choice first, then the browser's Accept-Language
 * list in order of preference, then the default. Region tags count for their language (he-IL → he).
 * Older browsers send "iw" for Hebrew.
 */
export function negotiateLocale(
  cookieValue: string | undefined,
  acceptLanguage: string | null,
): Locale {
  if (isLocale(cookieValue)) return cookieValue;
  for (const tag of parseAcceptLanguage(acceptLanguage)) {
    const base = tag.split("-")[0]!.toLowerCase();
    const normalized = base === "iw" ? "he" : base;
    if (isLocale(normalized)) return normalized;
  }
  return defaultLocale;
}

/** "he-IL,he;q=0.9,en;q=0.8" → ["he-IL", "he", "en"], highest quality first, q=0 dropped. */
export function parseAcceptLanguage(header: string | null): string[] {
  if (!header) return [];
  return header
    .split(",")
    .slice(0, 20)
    .map((part, index) => {
      const [tag = "", ...params] = part.trim().split(";");
      const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
      const quality = q ? Number.parseFloat(q.slice(2)) : 1;
      return {
        tag: tag.trim(),
        quality: Number.isFinite(quality) ? quality : 0,
        index,
      };
    })
    .filter(
      (entry) => entry.tag !== "" && entry.tag !== "*" && entry.quality > 0,
    )
    .sort((a, b) => b.quality - a.quality || a.index - b.index)
    .map((entry) => entry.tag);
}

/** "/he/c/rings" → { locale: "he", rest: "/c/rings" }; "/c/rings" → { locale: null, rest: "/c/rings" }. */
export function splitLocale(pathname: string): {
  locale: Locale | null;
  rest: string;
} {
  const [, first = "", ...tail] = pathname.split("/");
  if (isLocale(first)) {
    const rest = `/${tail.join("/")}`;
    return {
      locale: first,
      rest: rest === "/" ? "/" : rest.replace(/\/+$/, "") || "/",
    };
  }
  return { locale: null, rest: pathname || "/" };
}

/** The address of `path` (starting with "/") in `locale`. */
export function localizePath(locale: Locale, path: string): string {
  return path === "/" ? `/${locale}` : `/${locale}${path}`;
}

/** The current page in another language, so switching keeps the visitor where they are. */
export function switchLocalePath(pathname: string, target: Locale): string {
  return localizePath(target, splitLocale(pathname).rest);
}

export const allLocales = locales;
