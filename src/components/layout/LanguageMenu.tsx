"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import {
  htmlLang,
  localeDirection,
  localeNames,
  locales,
  type Locale,
} from "@/i18n/config";
import { switchLocalePath } from "@/i18n/negotiate";
import { Icon } from "@/components/ui/Icon";

/** The same address in another language, keeping its query (a search, a sort, a page number). */
function useLanguageHref(locale: Locale) {
  const pathname = usePathname() ?? `/${locale}`;
  const query = useSearchParams()?.toString() ?? "";
  return (code: Locale) =>
    `${switchLocalePath(pathname, code)}${query ? `?${query}` : ""}`;
}

/**
 * Language choice. Each language is a plain link to the same page in that language (a full page
 * load, so direction, fonts and text all switch together); the choice is remembered by the server.
 */
export function LanguageMenu({
  locale,
  label,
}: {
  locale: Locale;
  label: string;
}) {
  const hrefFor = useLanguageHref(locale);
  const ref = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const details = ref.current;
    if (!details) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== "Escape") return;
      if (event instanceof MouseEvent && details.contains(event.target as Node))
        return;
      if (details.open) {
        details.open = false;
        if (event instanceof KeyboardEvent)
          details.querySelector("summary")?.focus();
      }
    };
    document.addEventListener("click", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("click", close);
      document.removeEventListener("keydown", close);
    };
  }, []);

  return (
    <details ref={ref} className="group relative">
      <summary
        className="flex h-10 cursor-pointer list-none items-center gap-1.5 rounded-[var(--radius-control)] px-2 text-sm text-onyx hover:bg-onyx/[0.04] [&::-webkit-details-marker]:hidden"
        aria-label={`${label}: ${localeNames[locale]}`}
      >
        <Icon name="globe" size={18} />
        <span className="hidden sm:inline">{localeNames[locale]}</span>
        <Icon
          name="chevronDown"
          size={14}
          className="transition-transform group-open:rotate-180"
        />
      </summary>
      <ul className="absolute end-0 top-full z-30 mt-1 min-w-40 border border-line bg-ivory py-1.5 shadow-[0_12px_32px_-12px_rgba(22,19,15,0.25)]">
        {locales.map((code) => (
          <li key={code}>
            <a
              href={hrefFor(code)}
              hrefLang={htmlLang[code]}
              lang={htmlLang[code]}
              dir={localeDirection[code]}
              aria-current={code === locale ? "true" : undefined}
              className="flex items-center justify-between gap-6 px-4 py-2 text-[0.9375rem] text-onyx hover:bg-sand/60 aria-[current]:font-medium"
            >
              {localeNames[code as Locale]}
              {code === locale && (
                <Icon name="check" size={16} className="text-gold-ink" />
              )}
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** The same choice as a row of links, for the phone menu, where a drop-down would be cut off. */
export function LanguageLinks({
  locale,
  label,
}: {
  locale: Locale;
  label: string;
}) {
  const hrefFor = useLanguageHref(locale);
  return (
    <nav aria-label={label} className="flex items-center gap-1">
      <Icon name="globe" size={18} className="me-1 text-taupe" />
      {locales.map((code) => (
        <a
          key={code}
          href={hrefFor(code)}
          hrefLang={htmlLang[code]}
          lang={htmlLang[code]}
          dir={localeDirection[code]}
          aria-current={code === locale ? "true" : undefined}
          className="flex min-h-11 items-center px-2 text-[0.9375rem] text-taupe hover:text-onyx aria-[current]:text-onyx aria-[current]:underline aria-[current]:decoration-gold-ink aria-[current]:underline-offset-4"
        >
          {localeNames[code as Locale]}
        </a>
      ))}
    </nav>
  );
}
