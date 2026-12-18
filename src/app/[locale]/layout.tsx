import { cookies } from "next/headers";
import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import { fontVariables } from "@/app/fonts";
import { SiteFooter } from "@/components/layout/SiteFooter";
import type { NavItem } from "@/components/layout/NavLinks";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { localizePath } from "@/i18n/negotiate";
import { getMenuCategories } from "@/lib/catalog/categories";
import { categoryPath } from "@/lib/catalog/shared";
import { showDemoNotice } from "@/lib/demo-notice";
import { channelsAvailable } from "@/lib/messages/service";
import { htmlLang, isLocale, localeDirection, locales } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { getCustomer } from "@/lib/auth/session";
import { currentBagCount } from "@/lib/bag/session";
import { getDisplayCurrency } from "@/lib/preferences";
import { getActiveCurrencies } from "@/lib/money/active";
import { getContentSections, getPublishedPages } from "@/lib/content/cached";
import { Analytics } from "@/components/analytics/Analytics";
import { BotCheckProvider } from "@/components/BotCheck";
import { botCheckConfig } from "@/lib/security/bot-check-config";
import { analyticsConfig, asksForConsent } from "@/lib/analytics/config";
import { CONSENT_COOKIE, readConsent } from "@/lib/analytics/consent";
import { getSearchSettings } from "@/lib/search/settings";
import { openGraphLocale, pageAlternates, siteUrl } from "@/lib/seo";
import { getBrandName } from "@/lib/store-settings";
import "../globals.css";

export function generateStaticParams() {
  return locales.map((locale) => ({ locale }));
}

export const dynamicParams = false;

/*
 * Every page is built for each visit (it carries its own security nonce), never ahead of time, so a
 * build never opens the database: hosts often can't reach it while building.
 */
export const dynamic = "force-dynamic";

export const viewport: Viewport = {
  themeColor: "#f7f3eb",
  colorScheme: "light",
};

export async function generateMetadata({
  params,
}: LayoutProps<"/[locale]">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const dict = getDictionary(locale);
  const search = await getSearchSettings();
  return {
    metadataBase: siteUrl(),
    title: {
      default: dict.meta.title,
      template: `%s | ${await getBrandName()}`,
    },
    description: dict.meta.description,
    alternates: pageAlternates(locale, "/"),
    openGraph: {
      type: "website",
      siteName: await getBrandName(),
      ...openGraphLocale(locale),
    },
    formatDetection: { telephone: false, address: false, email: false },
    verification: {
      google: search.googleVerification ?? undefined,
      other: search.bingVerification
        ? { "msvalidate.01": search.bingVerification }
        : undefined,
    },
  };
}

export default async function LocaleLayout({
  children,
  params,
}: LayoutProps<"/[locale]">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const dict = getDictionary(locale);
  const [
    currency,
    currencies,
    brandName,
    categories,
    demo,
    customer,
    bagCount,
    policies,
    sections,
  ] = await Promise.all([
    getDisplayCurrency(),
    getActiveCurrencies(),
    getBrandName(),
    getMenuCategories(locale),
    showDemoNotice(),
    getCustomer(),
    currentBagCount(),
    getPublishedPages(locale),
    getContentSections(locale),
  ]);
  const analytics = analyticsConfig();
  const botCheck = botCheckConfig();
  const menu: NavItem[] = categories.map((category) => ({
    href: categoryPath(locale, category.slug),
    label: category.name,
    children: category.children.map((child) => ({
      href: categoryPath(locale, child.slug),
      label: child.name,
    })),
  }));
  if (menu.length > 0)
    menu.unshift({
      href: localizePath(locale, "/shop"),
      label: dict.nav.shopAll,
      exact: true,
    });

  return (
    <html
      lang={htmlLang[locale]}
      dir={localeDirection[locale]}
      className={fontVariables}
    >
      <body>
        <a
          href="#main"
          className="sr-only-focusable fixed start-4 top-4 z-50 bg-onyx px-4 py-2 text-sm text-pearl focus:not-sr-only"
        >
          {dict.a11y.skipToContent}
        </a>
        {demo && (
          <p className="page-gutter bg-onyx py-2 text-center text-xs text-pearl/85">
            {dict.preview.ribbon}
          </p>
        )}
        <SiteHeader
          locale={locale}
          dict={dict}
          currency={currency}
          currencies={currencies}
          brandName={brandName}
          menu={menu}
          signedIn={customer !== null}
          bagCount={bagCount}
        />
        <BotCheckProvider siteKey={botCheck?.siteKey ?? null} lang={locale}>
          <main
            id="main"
            tabIndex={-1}
            className="flex flex-1 flex-col focus:outline-none"
          >
            {children}
          </main>
          <SiteFooter
            locale={locale}
            newsletter={channelsAvailable().email}
            dict={dict}
            brandName={brandName}
            menu={menu}
            policies={policies
              .filter((page) => page.kind !== "about")
              .map((page) => ({
                href: localizePath(locale, `/policies/${page.kind}`),
                label: page.title,
              }))}
            cookieSettings={asksForConsent(analytics)}
            store={[
              ...policies
                .filter((page) => page.kind === "about")
                .map((page) => ({
                  href: localizePath(locale, "/about"),
                  label: page.title,
                })),
              ...(sections.journal
                ? [
                    {
                      href: localizePath(locale, "/journal"),
                      label: dict.content.journal,
                    },
                  ]
                : []),
              ...(sections.guides
                ? [
                    {
                      href: localizePath(locale, "/guides"),
                      label: dict.content.guides,
                    },
                  ]
                : []),
              ...(sections.faq
                ? [
                    {
                      href: localizePath(locale, "/faq"),
                      label: dict.content.faq,
                    },
                  ]
                : []),
              {
                href: localizePath(locale, "/contact"),
                label: dict.content.contact,
              },
            ]}
          />
        </BotCheckProvider>
        {asksForConsent(analytics) && (
          <Analytics
            setup={analytics}
            initial={readConsent((await cookies()).get(CONSENT_COOKIE)?.value)}
            labels={dict.consent}
            policyHref={
              policies.some((page) => page.kind === "cookies")
                ? localizePath(locale, "/policies/cookies")
                : policies.some((page) => page.kind === "privacy")
                  ? localizePath(locale, "/policies/privacy")
                  : null
            }
          />
        )}
      </body>
    </html>
  );
}
