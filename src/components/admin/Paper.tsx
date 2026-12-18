import Link from "next/link";
import type { ReactNode } from "react";
import { PrintButton } from "@/components/admin/PrintButton";
import type { AddressSnapshot } from "@/db/schema/commerce";
import { localeDirection, type Locale } from "@/i18n/config";
import { paperCountry } from "@/lib/admin/documents";
import type { StoreOrigin } from "@/lib/shipping/core";

/** A sheet for printing: a toolbar on screen only, then the page in the order's language. */
export function Paper({
  number,
  locale,
  notice,
  children,
}: {
  number: string;
  locale: Locale;
  notice?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-h-dvh bg-sand/40 print:bg-transparent">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-pearl px-6 py-3 print:hidden">
        <Link
          href={`/admin/orders/${number}`}
          className="text-sm text-taupe underline decoration-line underline-offset-4 hover:text-onyx"
        >
          Back to order {number}
        </Link>
        {notice && <p className="text-sm text-taupe">{notice}</p>}
        <PrintButton />
      </div>
      <article
        lang={locale}
        dir={localeDirection[locale]}
        className="mx-auto my-8 flex w-full max-w-[210mm] flex-col gap-8 bg-ivory p-[14mm] text-[0.9375rem] shadow-sm print:m-0 print:max-w-none print:p-0 print:shadow-none"
      >
        {children}
      </article>
    </div>
  );
}

export function PaperAddress({
  locale,
  address,
}: {
  locale: Locale;
  address: AddressSnapshot | StoreOrigin | null;
}) {
  if (!address) return null;
  const name = "fullName" in address ? address.fullName : address.name;
  return (
    <address className="not-italic">
      <span className="block font-medium">{name}</span>
      {address.company && <span className="block">{address.company}</span>}
      <span className="block">{address.line1}</span>
      {address.line2 && <span className="block">{address.line2}</span>}
      <span className="block">
        {[address.postalCode, address.city].filter(Boolean).join(" ")}
        {address.region ? `, ${address.region}` : ""}
      </span>
      <span className="block">{paperCountry(locale, address.countryCode)}</span>
      {address.phone && (
        <span className="block" dir="ltr">
          {address.phone}
        </span>
      )}
    </address>
  );
}
