import Link from "next/link";
import { NewsletterForm } from "@/components/account/MessageForms";
import { CookieSettingsButton } from "@/components/analytics/Analytics";
import { Monogram } from "@/components/brand/Monogram";
import type { Locale } from "@/i18n/config";
import { fill, type Dictionary } from "@/i18n/dictionaries";
import type { NavItem } from "./NavLinks";

/** Keeps a Latin name in one piece inside Arabic or Hebrew text (Unicode first-strong isolate). */
const isolate = (text: string) => `⁨${text}⁩`;

/* Footer: the newsletter sign-up (when email can be sent), the shop's sections, the store's
   published pages, then the monogram and rights. */
export function SiteFooter({
  locale,
  dict,
  brandName,
  menu,
  policies,
  store,
  newsletter,
  cookieSettings,
}: {
  locale: Locale;
  dict: Dictionary;
  brandName: string;
  menu: NavItem[];
  policies: Array<{ href: string; label: string }>;
  /** About, journal, guides, questions and contact: whichever exist in this language. */
  store: Array<{ href: string; label: string }>;
  newsletter: boolean;
  /** Shown when visitors are asked about cookies, to change the answer later. */
  cookieSettings: boolean;
}) {
  return (
    <footer className="page-gutter mt-auto bg-pearl">
      <hr className="rule-champagne mx-auto max-w-[var(--container-page)]" />
      {newsletter && (
        <section
          aria-labelledby="newsletter-title"
          className="mx-auto grid max-w-[var(--container-page)] gap-6 pt-12 md:grid-cols-[minmax(0,1fr)_minmax(0,28rem)] md:gap-16"
        >
          <div className="flex flex-col gap-2">
            <h2
              id="newsletter-title"
              className="font-display text-3xl text-onyx"
            >
              {fill(dict.messages.newsletterTitle, {
                brand: isolate(brandName),
              })}
            </h2>
            <p className="max-w-md text-[0.9375rem] text-taupe">
              {dict.messages.newsletterIntro}
            </p>
          </div>
          <NewsletterForm
            locale={locale}
            t={dict.messages}
            brand={isolate(brandName)}
          />
        </section>
      )}
      {menu.length > 0 && (
        <nav
          aria-label={dict.nav.main}
          className="mx-auto max-w-[var(--container-page)] pt-10"
        >
          <ul className="flex flex-wrap gap-x-8 gap-y-3 text-[0.9375rem]">
            {menu.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="text-onyx/80 underline-offset-4 hover:text-onyx hover:underline"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
      {store.length > 0 && (
        <nav
          aria-label={dict.content.storeNav}
          className="mx-auto max-w-[var(--container-page)] pt-4"
        >
          <ul className="flex flex-wrap gap-x-8 gap-y-3 text-[0.9375rem]">
            {store.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="text-onyx/80 underline-offset-4 hover:text-onyx hover:underline"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
      {(policies.length > 0 || cookieSettings) && (
        <nav
          aria-label={dict.pages.policies}
          className="mx-auto max-w-[var(--container-page)] pt-6"
        >
          <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            {policies.map((page) => (
              <li key={page.href}>
                <Link
                  href={page.href}
                  className="text-taupe underline-offset-4 hover:text-onyx hover:underline"
                >
                  {page.label}
                </Link>
              </li>
            ))}
            {cookieSettings && (
              <li className="text-taupe">
                <CookieSettingsButton label={dict.consent.settings} />
              </li>
            )}
          </ul>
        </nav>
      )}
      <div className="mx-auto flex max-w-[var(--container-page)] items-center justify-between gap-6 py-8">
        <Monogram size={36} />
        <p className="text-sm text-taupe">
          {fill(dict.footer.rights, {
            year: new Date().getFullYear(),
            brand: isolate(brandName),
          })}
        </p>
      </div>
    </footer>
  );
}
