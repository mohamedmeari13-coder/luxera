import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LinkActionForm } from "@/components/account/MessageForms";
import { isLocale } from "@/i18n/config";
import { fill, getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import { privatePage } from "@/lib/auth/page-meta";
import { getBrandName } from "@/lib/store-settings";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/newsletter/confirm">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return privatePage(getDictionary(locale).messages.confirmTitle);
}

/**
 * The link in the confirmation email opens this page; the subscription starts only when the button
 * is pressed, so a mail scanner opening the link cannot subscribe anyone.
 */
export default async function ConfirmNewsletterPage({
  params,
  searchParams,
}: PageProps<"/[locale]/newsletter/confirm">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const query = await searchParams;
  const t = getDictionary(locale).messages;
  const brand = await getBrandName();
  const s = typeof query.s === "string" ? query.s : "";
  const k = typeof query.k === "string" ? query.k : "";
  return (
    <div className="page-gutter pb-24 pt-12 sm:pt-16">
      <div className="mx-auto flex max-w-xl flex-col gap-6">
        <h1 className="font-display text-4xl text-onyx md:text-5xl">
          {t.confirmTitle}
        </h1>
        {s && k ? (
          <>
            <p className="text-[0.9375rem] text-onyx/85">
              {fill(t.confirmBody, { brand })}
            </p>
            <LinkActionForm
              locale={locale}
              kind="confirm"
              fields={{ s, k }}
              label={t.confirmButton}
            />
          </>
        ) : (
          <p className="text-[0.9375rem] text-onyx/85">{t.confirmInvalid}</p>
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
