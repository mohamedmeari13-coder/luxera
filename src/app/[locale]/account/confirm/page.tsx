import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AuthShell } from "@/components/account/AuthShell";
import { ConfirmForm } from "@/components/account/AuthForms";
import { Notice } from "@/components/ui/Notice";
import { getDb } from "@/db";
import { isLocale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { linkTokenIsValid } from "@/lib/auth/core";
import { privatePage, queryValue } from "@/lib/auth/page-meta";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/account/confirm">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return privatePage(getDictionary(locale).mail.verifyAction);
}

/*
 * Opened from the confirmation email. The page asks for one press of a button instead of confirming
 * on opening, because email scanners open links by themselves and would use the link up.
 */
export default async function ConfirmPage({
  params,
  searchParams,
}: PageProps<"/[locale]/account/confirm">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const dict = getDictionary(locale);
  const t = { account: dict.account, forms: dict.forms, mail: dict.mail };
  const token = queryValue((await searchParams).token) ?? "";
  const valid =
    token !== "" && (await linkTokenIsValid(await getDb(), "verify", token));
  return (
    <AuthShell title={dict.mail.verifyAction}>
      {valid ? (
        <ConfirmForm locale={locale} token={token} t={t} />
      ) : (
        <Notice tone="topaz">{dict.account.linkInvalid}</Notice>
      )}
    </AuthShell>
  );
}
