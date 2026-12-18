import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AuthShell } from "@/components/account/AuthShell";
import { SignInCodeForm } from "@/components/account/SecurityForms";
import { isLocale } from "@/i18n/config";
import { fill, getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import { privatePage, queryValue } from "@/lib/auth/page-meta";
import { safeReturnPath } from "@/lib/auth/return-path";
import { codeStep, getCustomer } from "@/lib/auth/session";
import { getBrandName } from "@/lib/store-settings";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/account/sign-in/code">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return privatePage(getDictionary(locale).account.codeTitle);
}

/** The second step of signing in, for accounts with two-step sign-in switched on. */
export default async function SignInCodePage({
  params,
  searchParams,
}: PageProps<"/[locale]/account/sign-in/code">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const next = safeReturnPath(locale, queryValue((await searchParams).next));
  if (await getCustomer()) redirect(next);
  const dict = getDictionary(locale);
  if (!(await codeStep()))
    redirect(`${localizePath(locale, "/account/sign-in")}?expired=1`);
  return (
    <AuthShell
      title={dict.account.codeTitle}
      intro={fill(dict.account.codeIntro, { brand: await getBrandName() })}
      aside={
        <Link
          href={localizePath(locale, "/account/sign-in")}
          className="text-onyx underline decoration-gold-ink underline-offset-4"
        >
          {dict.account.signInTitle}
        </Link>
      }
    >
      <SignInCodeForm locale={locale} next={next} t={dict.account} />
    </AuthShell>
  );
}
