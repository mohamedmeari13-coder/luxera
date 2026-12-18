import type { Locale } from "@/i18n/config";

/**
 * Where to go after signing in. Only a page of this store in the same language is accepted, so a
 * crafted link cannot send the customer to another site ("//evil.example", "/\\evil", "https://…").
 */
export function safeReturnPath(
  locale: Locale,
  value: unknown,
  fallback = `/${locale}/account`,
): string {
  if (typeof value !== "string" || value.length > 300) return fallback;
  if (value !== `/${locale}` && !value.startsWith(`/${locale}/`))
    return fallback;
  if (/[\\\s]|\/\/|%2f|%5c/i.test(value) || value.includes("@"))
    return fallback;
  return value;
}
