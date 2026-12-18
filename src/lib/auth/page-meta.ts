import type { Metadata } from "next";

/** Account pages are private: never listed by search engines, and their links are not followed. */
export function privatePage(title: string): Metadata {
  return { title, robots: { index: false, follow: false } };
}

/** The first value of a query parameter. */
export function queryValue(
  value: string | string[] | undefined,
): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
