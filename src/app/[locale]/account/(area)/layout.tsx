import { notFound } from "next/navigation";
import { signOut } from "@/app/actions/account";
import { NavLink } from "@/components/layout/NavLinks";
import { getDb } from "@/db";
import { isLocale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import { loyaltySettings } from "@/lib/marketing/loyalty-settings";

/** The signed-in area: its own menu beside the page (above it on phones). Each page checks the sign-in itself. */
export default async function AccountAreaLayout({
  children,
  params,
}: LayoutProps<"/[locale]/account">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const dict = getDictionary(locale);
  const rewards = await loyaltySettings(await getDb());
  const links = [
    {
      href: localizePath(locale, "/account"),
      label: dict.account.overviewTitle,
      exact: true,
    },
    {
      href: localizePath(locale, "/account/details"),
      label: dict.account.detailsTitle,
    },
    {
      href: localizePath(locale, "/account/addresses"),
      label: dict.account.addressesTitle,
    },
    {
      href: localizePath(locale, "/account/messages"),
      label: dict.messages.title,
    },
    // Shown once the store runs points or invites.
    ...(rewards.enabled || rewards.referralsEnabled
      ? [
          {
            href: localizePath(locale, "/account/rewards"),
            label: dict.rewards.title,
          },
        ]
      : []),
  ];
  const linkClass =
    "flex min-h-11 items-center border-b-2 border-transparent text-[0.9375rem] text-taupe hover:text-onyx aria-[current]:border-gold-ink aria-[current]:text-onyx lg:border-b-0 lg:border-s-2 lg:ps-4";
  return (
    <div className="page-gutter pb-24 pt-8 sm:pt-12">
      <div className="mx-auto grid max-w-[var(--container-page)] gap-8 lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-16">
        <nav
          aria-label={dict.account.areaLabel}
          className="border-b border-line lg:border-b-0 lg:pt-3"
        >
          <ul className="-mb-px flex flex-wrap gap-x-6 lg:flex-col lg:gap-1">
            {links.map((link) => (
              <li key={link.href}>
                <NavLink
                  href={link.href}
                  exact={link.exact}
                  className={linkClass}
                >
                  {link.label}
                </NavLink>
              </li>
            ))}
            <li className="lg:mt-6">
              <form action={signOut}>
                <input type="hidden" name="locale" value={locale} />
                <button type="submit" className={linkClass}>
                  {dict.account.signOut}
                </button>
              </form>
            </li>
          </ul>
        </nav>
        <div className="min-w-0">{children}</div>
      </div>
    </div>
  );
}
