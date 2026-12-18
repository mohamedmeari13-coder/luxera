import { htmlLang, type Locale } from "@/i18n/config";

/** A country's name in the reader's language, from the browser's or server's own data. */
export function countryName(code: string, locale: Locale): string {
  try {
    return (
      new Intl.DisplayNames([htmlLang[locale]], { type: "region" }).of(code) ??
      code
    );
  } catch {
    return code;
  }
}

/** Countries as select options, sorted by name in the reader's language. */
export function countryOptions(
  codes: readonly string[],
  locale: Locale,
): Array<{ code: string; name: string }> {
  const collator = new Intl.Collator(htmlLang[locale]);
  return codes
    .map((code) => ({ code, name: countryName(code, locale) }))
    .sort((a, b) => collator.compare(a.name, b.name));
}
