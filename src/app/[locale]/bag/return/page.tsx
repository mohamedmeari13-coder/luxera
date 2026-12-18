import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { OpenBagForm } from "@/components/bag/OpenBagForm";
import { isLocale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import { privatePage } from "@/lib/auth/page-meta";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/bag/return">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return privatePage(getDictionary(locale).bagReturn.title);
}

/**
 * Where a bag reminder's link leads. The bag moves to this browser only when the button is pressed,
 * so a mail scanner opening the link changes nothing.
 */
export default async function BagReturnPage({
  params,
  searchParams,
}: PageProps<"/[locale]/bag/return">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const query = await searchParams;
  const dict = getDictionary(locale);
  const t = dict.bagReturn;
  const c = typeof query.c === "string" ? query.c : "";
  const k = typeof query.k === "string" ? query.k : "";
  return (
    <div className="page-gutter pb-24 pt-12 sm:pt-16">
      <div className="mx-auto flex max-w-xl flex-col gap-6">
        <h1 className="font-display text-4xl text-onyx md:text-5xl">
          {t.title}
        </h1>
        {c && k ? (
          <>
            <p className="text-[0.9375rem] text-onyx/85">{t.body}</p>
            <OpenBagForm locale={locale} c={c} k={k} label={t.button} />
          </>
        ) : (
          <p className="text-[0.9375rem] text-onyx/85">{t.invalid}</p>
        )}
        <Link
          href={localizePath(locale, "/")}
          className="self-start text-[0.9375rem] text-onyx underline decoration-line underline-offset-4 hover:decoration-gold-ink"
        >
          {dict.messages.backToShop}
        </Link>
      </div>
    </div>
  );
}
