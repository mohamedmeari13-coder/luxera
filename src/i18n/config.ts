/*
 * The store's languages. Every page lives under a language prefix (/ar, /he, /en): one address per
 * page and language, which is what search engines need for hreflang and canonical tags.
 * Adding a language later: add its code here, write its dictionary, and give it a direction.
 */
export const locales = ["en", "ar", "he"] as const;
export type Locale = (typeof locales)[number];

/** Used for the x-default alternate and when nothing tells us what the visitor reads. */
export const defaultLocale: Locale = "en";

export function isLocale(value: string | null | undefined): value is Locale {
  return value != null && (locales as readonly string[]).includes(value);
}

export const localeDirection: Record<Locale, "rtl" | "ltr"> = {
  en: "ltr",
  ar: "rtl",
  he: "rtl",
};

/** Tags handed to Intl. Arabic keeps Western digits (1,250 not ١٬٢٥٠), as stores in the region print prices. */
export const intlLocale: Record<Locale, string> = {
  en: "en-GB",
  ar: "ar-u-nu-latn",
  he: "he-IL",
};

/** For <html lang> and hreflang. */
export const htmlLang: Record<Locale, string> = {
  en: "en",
  ar: "ar",
  he: "he",
};

/** Each language named in itself, for the language selector. */
export const localeNames: Record<Locale, string> = {
  en: "English",
  ar: "العربية",
  he: "עברית",
};

/** Open Graph locale codes. */
export const ogLocale: Record<Locale, string> = {
  en: "en_GB",
  ar: "ar_AR",
  he: "he_IL",
};

/** Cookie that remembers the visitor's language choice for a year. */
export const LOCALE_COOKIE = "lux_locale";
