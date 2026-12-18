import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AuthShell } from "@/components/account/AuthShell";
import { LinkInvalid, ResetForm } from "@/components/account/AuthForms";
import { getDb } from "@/db";
import { isLocale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import { linkTokenIsValid } from "@/lib/auth/core";
import { privatePage, queryValue } from "@/lib/auth/page-meta";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/account/reset">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return privatePage(getDictionary(locale).account.resetTitle);
}

/** Opened from the email. Checking the link does not use it up: only saving a new password does. */
export default async function ResetPage({
  params,
  searchParams,
}: PageProps<"/[locale]/account/reset">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const dict = getDictionary(locale);
  const t = { account: dict.account, forms: dict.forms, mail: dict.mail };
  const token = queryValue((await searchParams).token) ?? "";
  const valid =
    token !== "" && (await linkTokenIsValid(await getDb(), "reset", token));
  const forgotHref = localizePath(locale, "/account/forgot");
  return (
    <AuthShell title={dict.account.resetTitle}>
      {valid ? (
        <ResetForm
          locale={locale}
          token={token}
          t={t}
          forgotHref={forgotHref}
        />
      ) : (
        <LinkInvalid t={t} forgotHref={forgotHref} />
      )}
    </AuthShell>
  );
}
