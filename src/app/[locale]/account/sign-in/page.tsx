import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AuthShell } from "@/components/account/AuthShell";
import { SignInForm } from "@/components/account/AuthForms";
import { Notice } from "@/components/ui/Notice";
import { isLocale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import { privatePage, queryValue } from "@/lib/auth/page-meta";
import { safeReturnPath } from "@/lib/auth/return-path";
import { getCustomer } from "@/lib/auth/session";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/account/sign-in">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return privatePage(getDictionary(locale).account.signInTitle);
}

export default async function SignInPage({
  params,
  searchParams,
}: PageProps<"/[locale]/account/sign-in">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const query = await searchParams;
  const next = safeReturnPath(locale, queryValue(query.next));
  if (await getCustomer()) redirect(next);
  const dict = getDictionary(locale);
  const notice = queryValue(query.deleted)
    ? { tone: "emerald" as const, text: dict.account.deletedNotice }
    : queryValue(query.reset) === "two-step"
      ? { tone: "emerald" as const, text: dict.account.resetTwoStep }
      : queryValue(query.expired)
        ? { tone: "topaz" as const, text: dict.account.codeExpired }
        : null;
  const t = { account: dict.account, forms: dict.forms, mail: dict.mail };
  return (
    <AuthShell
      title={dict.account.signInTitle}
      intro={dict.account.signInIntro}
      aside={
        <p>
          {dict.account.noAccount}{" "}
          <Link
            href={localizePath(locale, "/account/register")}
            className="text-onyx underline decoration-gold-ink underline-offset-4"
          >
            {dict.account.createLink}
          </Link>
        </p>
      }
    >
      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
      <SignInForm
        locale={locale}
        next={next}
        t={t}
        forgotHref={localizePath(locale, "/account/forgot")}
      />
    </AuthShell>
  );
}
