import Link from "next/link";
import { Wordmark } from "@/components/brand/Wordmark";
import { Icon } from "@/components/ui/Icon";
import type { Locale } from "@/i18n/config";
import { fill, type Dictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import type { CurrencyCode } from "@/lib/money/currencies";
import { currencyName, currencySymbol } from "@/lib/money/format";
import { CurrencyForm } from "./CurrencyForm";
import { LanguageLinks, LanguageMenu } from "./LanguageMenu";
import { MobileMenu } from "./MobileMenu";
import { CategoryBar, NavLink, type NavItem } from "./NavLinks";

type Props = {
  locale: Locale;
  dict: Dictionary;
  currency: CurrencyCode;
  /** The currencies switched on: the selector shows only when there is a choice. */
  currencies: CurrencyCode[];
  brandName: string;
  menu: NavItem[];
  signedIn: boolean;
  bagCount: number;
};

/*
 * Header: menu and search at the start, the wordmark centred, language and currency at the end.
 * On large screens the categories sit in a bar under it. On phones, language and currency move into
 * the menu so the account and bag stay in reach.
 */
export function SiteHeader({
  locale,
  dict,
  currency,
  currencies,
  brandName,
  menu,
  signedIn,
  bagCount,
}: Props) {
  const options = currencies.map((code) => ({
    code,
    symbol: currencySymbol(code),
    name: currencyName(code, locale),
  }));
  const searchHref = localizePath(locale, "/search");
  const preferences = (
    <>
      <LanguageMenu locale={locale} label={dict.preferences.language} />
      {options.length > 1 && (
        <CurrencyForm
          current={currency}
          options={options}
          label={dict.preferences.currency}
          applyLabel={dict.preferences.apply}
        />
      )}
    </>
  );
  const iconLink =
    "relative flex size-11 items-center justify-center rounded-[var(--radius-control)] text-onyx hover:bg-onyx/[0.04] aria-[current]:text-gold-ink";
  const accountLabel = signedIn ? dict.nav.account : dict.nav.signIn;
  return (
    <header className="page-gutter relative z-20 border-b border-line/70 bg-pearl">
      <div className="mx-auto grid h-16 max-w-[var(--container-page)] grid-cols-[1fr_auto_1fr] items-center sm:h-20">
        <div className="flex items-center gap-1">
          <MobileMenu
            items={menu}
            label={dict.nav.main}
            openLabel={dict.nav.openMenu}
            closeLabel={dict.nav.closeMenu}
            extra={
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 sm:hidden">
                <LanguageLinks
                  locale={locale}
                  label={dict.preferences.language}
                />
                {options.length > 1 && (
                  <CurrencyForm
                    current={currency}
                    options={options}
                    label={dict.preferences.currency}
                    applyLabel={dict.preferences.apply}
                  />
                )}
              </div>
            }
          />
          <Link
            href={searchHref}
            className="flex h-11 items-center gap-2 rounded-[var(--radius-control)] px-2 text-sm text-onyx hover:bg-onyx/[0.04] lg:-ms-2"
          >
            <Icon name="search" size={20} />
            <span className="sr-only lg:not-sr-only">{dict.nav.search}</span>
          </Link>
        </div>
        <Link
          href={localizePath(locale, "/")}
          className="justify-self-center px-2 py-1"
        >
          <Wordmark
            name={brandName}
            label={fill(dict.a11y.home, { brand: brandName })}
            className="text-[1.375rem] sm:text-[1.75rem]"
          />
        </Link>
        <div className="flex items-center justify-self-end gap-0.5 sm:gap-1">
          <nav
            aria-label={dict.a11y.preferences}
            className="hidden items-center gap-0.5 sm:flex sm:gap-1"
          >
            {preferences}
          </nav>
          <NavLink href={localizePath(locale, "/account")} className={iconLink}>
            <Icon name="user" size={21} />
            <span className="sr-only">{accountLabel}</span>
          </NavLink>
          <NavLink
            href={localizePath(locale, "/bag")}
            exact
            className={iconLink}
          >
            <Icon name="bag" size={21} />
            <span className="sr-only">
              {fill(dict.bag.headerLabel, { count: bagCount })}
            </span>
            {bagCount > 0 && (
              <span
                aria-hidden="true"
                className="absolute end-0.5 top-1 flex h-[1.125rem] min-w-[1.125rem] items-center justify-center rounded-full bg-onyx px-1 text-[0.6875rem] font-medium leading-none tabular-nums text-pearl"
              >
                {bagCount > 99 ? "99+" : bagCount}
              </span>
            )}
          </NavLink>
        </div>
      </div>
      <CategoryBar items={menu} label={dict.nav.main} />
    </header>
  );
}
