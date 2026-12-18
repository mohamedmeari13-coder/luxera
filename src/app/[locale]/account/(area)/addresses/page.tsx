import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { deleteAddress, makeDefaultAddress } from "@/app/actions/addresses";
import { AddressForm } from "@/components/account/AccountForms";
import { AddressLines } from "@/components/account/AddressLines";
import { Badge } from "@/components/ui/Badge";
import { ButtonLink } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { getDb } from "@/db";
import { isLocale } from "@/i18n/config";
import { fill, getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import {
  countryRules,
  listAddresses,
  MAX_ADDRESSES,
} from "@/lib/account/addresses";
import { privatePage, queryValue } from "@/lib/auth/page-meta";
import { requireCustomer } from "@/lib/auth/session";
import { countryOptions } from "@/lib/geo/names";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/account/addresses">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return privatePage(getDictionary(locale).account.addressesTitle);
}

export default async function AddressesPage({
  params,
  searchParams,
}: PageProps<"/[locale]/account/addresses">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const here = localizePath(locale, "/account/addresses");
  const { customer } = await requireCustomer(locale, here);
  const dict = getDictionary(locale);
  const t = { account: dict.account, address: dict.address, forms: dict.forms };
  const query = await searchParams;
  const db = await getDb();
  const saved = await listAddresses(db, customer.id);
  const editId = queryValue(query.edit);
  const editing = editId
    ? saved.find((address) => address.id === editId)
    : undefined;
  const adding =
    !editing && queryValue(query.new) === "1" && saved.length < MAX_ADDRESSES;

  if (editing || adding) {
    const countries = countryOptions(
      (await countryRules(db, false)).map((rule) => rule.code),
      locale,
    );
    const initial = editing
      ? { ...editing, isDefault: undefined, id: undefined }
      : {
          fullName: customer.name,
          phone: customer.phone ?? undefined,
          countryCode: locale === "en" ? undefined : "IL",
        };
    return (
      <section
        aria-labelledby="address-form-title"
        className="flex max-w-xl flex-col gap-6"
      >
        <h1
          id="address-form-title"
          className="font-display text-4xl text-onyx md:text-5xl"
        >
          {editing ? dict.address.editTitle : dict.address.add}
        </h1>
        <AddressForm
          locale={locale}
          t={t}
          countries={countries}
          initial={initial as Record<string, string | undefined>}
          id={editing?.id}
          isDefault={editing?.isDefault ?? false}
          cancelHref={here}
        />
      </section>
    );
  }

  const quiet =
    "text-sm text-onyx underline decoration-line underline-offset-4 hover:decoration-gold-ink";
  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="font-display text-4xl text-onyx md:text-5xl">
          {dict.account.addressesTitle}
        </h1>
        {saved.length < MAX_ADDRESSES && (
          <ButtonLink
            href={`${here}?new=1`}
            variant="outline"
            size="sm"
            icon="plus"
          >
            {dict.address.add}
          </ButtonLink>
        )}
      </header>
      {queryValue(query.saved) && (
        <Notice tone="emerald">{dict.account.saved}</Notice>
      )}
      {queryValue(query.deleted) && (
        <Notice tone="emerald">{dict.address.deleted}</Notice>
      )}
      {saved.length >= MAX_ADDRESSES && (
        <Notice tone="sapphire">{dict.address.limit}</Notice>
      )}
      {saved.length === 0 ? (
        <p className="text-[0.9375rem] text-taupe">{dict.address.none}</p>
      ) : (
        <ul className="grid gap-x-10 gap-y-8 border-t border-line pt-6 md:grid-cols-2">
          {saved.map((address) => (
            <li key={address.id} className="flex flex-col items-start gap-4">
              {address.isDefault && (
                <Badge tone="outline">{dict.address.defaultBadge}</Badge>
              )}
              <AddressLines address={address} locale={locale} />
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                <Link
                  href={`${here}?edit=${address.id}`}
                  className={quiet}
                  aria-label={fill(dict.address.editNamed, {
                    name: address.fullName,
                  })}
                >
                  {dict.address.edit}
                </Link>
                {!address.isDefault && (
                  <form action={makeDefaultAddress}>
                    <input type="hidden" name="locale" value={locale} />
                    <input type="hidden" name="id" value={address.id} />
                    <button type="submit" className={quiet}>
                      {dict.address.makeDefault}
                    </button>
                  </form>
                )}
                <form action={deleteAddress}>
                  <input type="hidden" name="locale" value={locale} />
                  <input type="hidden" name="id" value={address.id} />
                  <button
                    type="submit"
                    className={`${quiet} text-garnet`}
                    aria-label={fill(dict.address.deleteNamed, {
                      name: address.fullName,
                    })}
                  >
                    {dict.address.delete}
                  </button>
                </form>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
