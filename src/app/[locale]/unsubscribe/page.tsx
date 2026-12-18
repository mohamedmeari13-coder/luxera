import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LinkActionForm } from "@/components/account/MessageForms";
import { isLocale } from "@/i18n/config";
import { fill, getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import { privatePage } from "@/lib/auth/page-meta";
import { unsubscribeTargetValid } from "@/lib/messages/consent";
import { getBrandName } from "@/lib/store-settings";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/unsubscribe">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return privatePage(getDictionary(locale).messages.unsubscribeTitle);
}

/** From the link in any marketing message: one button stops all marketing, on every channel. */
export default async function UnsubscribePage({
  params,
  searchParams,
}: PageProps<"/[locale]/unsubscribe">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const query = await searchParams;
  const t = getDictionary(locale).messages;
  const brand = await getBrandName();
  const who = typeof query.t === "string" ? query.t : null;
  const k = typeof query.k === "string" ? query.k : null;
  const valid = unsubscribeTargetValid(who, k);
  return (
    <div className="page-gutter pb-24 pt-12 sm:pt-16">
      <div className="mx-auto flex max-w-xl flex-col gap-6">
        <h1 className="font-display text-4xl text-onyx md:text-5xl">
          {t.unsubscribeTitle}
        </h1>
        {valid ? (
          <>
            <p className="text-[0.9375rem] text-onyx/85">
              {who.startsWith("c:")
                ? getDictionary(locale).bagReturn.stopBody
                : fill(t.unsubscribeBody, { brand })}
            </p>
            <LinkActionForm
              locale={locale}
              kind="unsubscribe"
              fields={{ t: who, k: k ?? "" }}
              label={
                who.startsWith("c:")
                  ? getDictionary(locale).bagReturn.stopButton
                  : t.unsubscribeButton
              }
            />
          </>
        ) : (
          <p className="text-[0.9375rem] text-onyx/85">
            {t.unsubscribeInvalid}
          </p>
        )}
        <Link
          href={localizePath(locale, "/")}
          className="self-start text-[0.9375rem] text-onyx underline decoration-line underline-offset-4 hover:decoration-gold-ink"
        >
          {t.backToShop}
        </Link>
      </div>
    </div>
  );
}
