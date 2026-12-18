import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AuthShell } from "@/components/account/AuthShell";
import { ForgotForm } from "@/components/account/AuthForms";
import { Notice } from "@/components/ui/Notice";
import { isLocale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import { privatePage } from "@/lib/auth/page-meta";
import { mailIsAvailable } from "@/lib/mail";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/account/forgot">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return privatePage(getDictionary(locale).account.forgotTitle);
}

export default async function ForgotPage({
  params,
}: PageProps<"/[locale]/account/forgot">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const dict = getDictionary(locale);
  const t = { account: dict.account, forms: dict.forms, mail: dict.mail };
  const available = mailIsAvailable();
  return (
    <AuthShell
      title={dict.account.forgotTitle}
      intro={available ? dict.account.forgotIntro : undefined}
      aside={
        <Link
          href={localizePath(locale, "/account/sign-in")}
          className="text-onyx underline decoration-gold-ink underline-offset-4"
        >
          {dict.account.signInLink}
        </Link>
      }
    >
      {available ? (
        <ForgotForm locale={locale} t={t} />
      ) : (
        <Notice tone="sapphire">{dict.account.forgotUnavailable}</Notice>
      )}
    </AuthShell>
  );
}
