import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AddressLines } from "@/components/account/AddressLines";
import { ButtonLink } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { getDb } from "@/db";
import { intlLocale, isLocale } from "@/i18n/config";
import { fill, getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import { listAddresses } from "@/lib/account/addresses";
import { privatePage, queryValue } from "@/lib/auth/page-meta";
import { requireCustomer } from "@/lib/auth/session";
import type { CurrencyCode } from "@/lib/money/currencies";
import { formatMoney } from "@/lib/money/format";
import { customerOrders } from "@/lib/orders/core";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/account">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return privatePage(getDictionary(locale).account.overviewTitle);
}

export default async function AccountPage({
  params,
  searchParams,
}: PageProps<"/[locale]/account">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { customer } = await requireCustomer(
    locale,
    localizePath(locale, "/account"),
  );
  const dict = getDictionary(locale);
  const query = await searchParams;
  const db = await getDb();
  const [addresses, orders] = await Promise.all([
    listAddresses(db, customer.id),
    customerOrders(db, customer.id),
  ]);
  const date = new Intl.DateTimeFormat(intlLocale[locale], {
    dateStyle: "medium",
  });
  const main = addresses.find((address) => address.isDefault) ?? addresses[0];
  const editLink =
    "text-sm text-onyx underline decoration-gold-ink underline-offset-4";
  return (
    <div className="flex flex-col gap-10">
      <header className="flex flex-col gap-2">
        <h1 className="font-display text-4xl text-onyx md:text-5xl">
          {dict.account.overviewTitle}
        </h1>
        <p className="text-[0.9375rem] text-taupe">
          {fill(dict.account.hello, {
            name: customer.firstName || customer.name,
          })}
        </p>
      </header>
      {queryValue(query.welcome) && (
        <Notice tone="emerald">{dict.account.confirmed}</Notice>
      )}
      {queryValue(query.reset) && (
        <Notice tone="emerald">{dict.account.resetDone}</Notice>
      )}
      <section
        aria-labelledby="orders-title"
        className="flex flex-col items-start gap-4 border-t border-line pt-6"
      >
        <h2 id="orders-title" className="font-display text-2xl text-onyx">
          {dict.account.ordersTitle}
        </h2>
        {orders.length > 0 ? (
          <ul className="flex w-full flex-col divide-y divide-line">
            {orders.map((order) => (
              <li key={order.id}>
                <Link
                  href={localizePath(locale, `/order/${order.number}`)}
                  className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 gap-y-0.5 py-4 text-[0.9375rem] hover:bg-ivory/60"
                >
                  <span className="font-medium text-onyx">
                    {fill(dict.order.title, { number: order.number })}
                  </span>
                  <span className="tabular-nums text-onyx">
                    {formatMoney(
                      order.totalMinor,
                      order.currency as CurrencyCode,
                      locale,
                    )}
                  </span>
                  <span className="text-sm text-taupe">
                    {date.format(order.placedAt)}
                  </span>
                  <span className="text-end text-sm text-taupe">
                    {order.paymentStatus === "refunded"
                      ? dict.order.refunded
                      : order.paymentStatus === "partially_refunded"
                        ? dict.order.partiallyRefunded
                        : dict.order.statuses[order.status]}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <>
            <p className="text-[0.9375rem] text-taupe">
              {dict.account.noOrders}
            </p>
            <ButtonLink
              href={localizePath(locale, "/shop")}
              variant="outline"
              size="sm"
            >
              {dict.bag.continueShopping}
            </ButtonLink>
          </>
        )}
      </section>
      <div className="grid gap-10 border-t border-line pt-6 md:grid-cols-2">
        <section
          aria-labelledby="details-title"
          className="flex flex-col items-start gap-3"
        >
          <h2 id="details-title" className="font-display text-2xl text-onyx">
            {dict.account.detailsTitle}
          </h2>
          <p className="text-[0.9375rem] leading-relaxed text-onyx/85">
            <span className="block font-medium text-onyx">{customer.name}</span>
            <span className="block">
              <bdi dir="ltr">{customer.email}</bdi>
            </span>
            {customer.phone && (
              <span className="block tabular-nums">
                <bdi dir="ltr">{customer.phone}</bdi>
              </span>
            )}
          </p>
          <Link
            href={localizePath(locale, "/account/details")}
            className={editLink}
          >
            {dict.address.edit}
          </Link>
        </section>
        <section
          aria-labelledby="addresses-title"
          className="flex flex-col items-start gap-3"
        >
          <h2 id="addresses-title" className="font-display text-2xl text-onyx">
            {dict.account.addressesTitle}
          </h2>
          {main ? (
            <AddressLines address={main} locale={locale} />
          ) : (
            <p className="text-[0.9375rem] text-taupe">{dict.address.none}</p>
          )}
          <Link
            href={localizePath(
              locale,
              main ? "/account/addresses" : "/account/addresses?new=1",
            )}
            className={editLink}
          >
            {main ? dict.address.edit : dict.address.add}
          </Link>
        </section>
      </div>
    </div>
  );
}
