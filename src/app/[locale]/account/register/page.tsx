import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AuthShell } from "@/components/account/AuthShell";
import { RegisterForm } from "@/components/account/AuthForms";
import { ButtonLink } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { isLocale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import { privatePage } from "@/lib/auth/page-meta";
import { getCustomer } from "@/lib/auth/session";
import { mailIsAvailable } from "@/lib/mail";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/account/register">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return privatePage(getDictionary(locale).account.registerTitle);
}

export default async function RegisterPage({
  params,
}: PageProps<"/[locale]/account/register">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  if (await getCustomer()) redirect(localizePath(locale, "/account"));
  const dict = getDictionary(locale);
  const t = { account: dict.account, forms: dict.forms, mail: dict.mail };
  return (
    <AuthShell
      title={dict.account.registerTitle}
      intro={dict.account.registerIntro}
      aside={
        <p>
          {dict.account.haveAccount}{" "}
          <Link
            href={localizePath(locale, "/account/sign-in")}
            className="text-onyx underline decoration-gold-ink underline-offset-4"
          >
            {dict.account.signInLink}
          </Link>
        </p>
      }
    >
      {mailIsAvailable() ? (
        <RegisterForm locale={locale} t={t} />
      ) : (
        <div className="flex flex-col items-start gap-5">
          <Notice tone="sapphire" className="self-stretch">
            {dict.account.registerUnavailable}
          </Notice>
          <ButtonLink href={localizePath(locale, "/shop")} variant="outline">
            {dict.bag.continueShopping}
          </ButtonLink>
        </div>
      )}
    </AuthShell>
  );
}
