import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { signOutOtherDevices } from "@/app/actions/account";
import { DetailsForm, PasswordForm } from "@/components/account/AccountForms";
import {
  BackupCodesForm,
  DeleteAccountForm,
  TwoStepConfirmForm,
  TwoStepOffForm,
} from "@/components/account/SecurityForms";
import { QrCode } from "@/components/admin/QrCode";
import { Button, ButtonLink } from "@/components/ui/Button";
import { getDb } from "@/db";
import { isLocale, localeNames, locales } from "@/i18n/config";
import { fill, getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import { countSessions } from "@/lib/auth/core";
import { privatePage, queryValue } from "@/lib/auth/page-meta";
import { requireCustomer } from "@/lib/auth/session";
import {
  backupCodesLeft,
  isStaffAccount,
  setupSecret,
} from "@/lib/auth/two-step";
import { getBrandName } from "@/lib/store-settings";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/account/details">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return privatePage(getDictionary(locale).account.detailsTitle);
}

export default async function DetailsPage({
  params,
  searchParams,
}: PageProps<"/[locale]/account/details">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { customer } = await requireCustomer(
    locale,
    localizePath(locale, "/account/details"),
  );
  const dict = getDictionary(locale);
  const t = { account: dict.account, address: dict.address, forms: dict.forms };
  const db = await getDb();
  const devices = await countSessions(db, customer.id);
  const staff = await isStaffAccount(db, customer.id);
  const codesLeft = staff ? null : await backupCodesLeft(db, customer.id);
  // The key is made only when the customer chooses to set up, and stays the same until confirmed.
  const setup =
    !staff &&
    codesLeft === null &&
    queryValue((await searchParams).setup) === "two-step"
      ? await setupSecret(db, customer.id, await getBrandName(), customer.email)
      : null;
  const detailsPath = localizePath(locale, "/account/details");
  const languages = locales.map((code) => ({ code, name: localeNames[code] }));
  return (
    <div className="flex flex-col gap-12">
      <section
        aria-labelledby="details-title"
        className="flex max-w-xl flex-col gap-6"
      >
        <h1
          id="details-title"
          className="font-display text-4xl text-onyx md:text-5xl"
        >
          {dict.account.detailsTitle}
        </h1>
        <DetailsForm
          locale={locale}
          t={t}
          email={customer.email}
          languages={languages}
          initial={{
            firstName: customer.firstName,
            lastName: customer.lastName,
            phone: customer.phone ?? "",
            language:
              customer.preferredLocale &&
              (locales as readonly string[]).includes(customer.preferredLocale)
                ? customer.preferredLocale
                : locale,
          }}
        />
      </section>
      <section
        aria-labelledby="password-title"
        className="flex max-w-xl flex-col gap-6 border-t border-line pt-8"
      >
        <h2 id="password-title" className="font-display text-2xl text-onyx">
          {dict.account.changePasswordTitle}
        </h2>
        <PasswordForm locale={locale} t={t} />
      </section>
      <section
        aria-labelledby="devices-title"
        className="flex max-w-xl flex-col items-start gap-4 border-t border-line pt-8"
      >
        <h2 id="devices-title" className="font-display text-2xl text-onyx">
          {dict.account.devicesTitle}
        </h2>
        <p className="text-[0.9375rem] text-onyx/85">
          {fill(dict.account.devicesCount, { count: devices })}
        </p>
        {devices > 1 && (
          <form action={signOutOtherDevices}>
            <input type="hidden" name="locale" value={locale} />
            <Button type="submit" variant="outline" size="sm">
              {dict.account.signOutOthers}
            </Button>
          </form>
        )}
      </section>
      <section
        id="two-step"
        aria-labelledby="two-step-title"
        className="flex max-w-xl scroll-mt-24 flex-col items-start gap-4 border-t border-line pt-8"
      >
        <h2 id="two-step-title" className="font-display text-2xl text-onyx">
          {dict.account.twoStepTitle}
        </h2>
        <p className="text-[0.9375rem] text-onyx/85">
          {dict.account.twoStepIntro}
        </p>
        {staff ? (
          <p className="text-[0.9375rem] text-taupe">
            {dict.account.twoStepStaff}
          </p>
        ) : codesLeft !== null ? (
          <>
            <p className="text-[0.9375rem] font-medium text-onyx">
              {fill(dict.account.twoStepIsOn, { count: codesLeft })}
            </p>
            <div className="flex w-full flex-col gap-8">
              <BackupCodesForm locale={locale} t={dict.account} />
              <TwoStepOffForm locale={locale} t={dict.account} />
            </div>
          </>
        ) : setup ? (
          <TwoStepConfirmForm locale={locale} t={dict.account}>
            <p className="text-[0.9375rem] text-onyx/85">
              {dict.account.twoStepScan}
            </p>
            <div className="flex flex-wrap items-center gap-6">
              <QrCode text={setup.uri} label={dict.account.twoStepQr} />
              <p className="flex flex-col gap-1 text-sm text-taupe">
                {dict.account.twoStepKey}
                <code
                  dir="ltr"
                  className="break-all font-mono text-base tracking-wider text-onyx"
                >
                  {setup.secret.replace(/(.{4})/g, "$1 ").trim()}
                </code>
              </p>
            </div>
          </TwoStepConfirmForm>
        ) : (
          <ButtonLink
            href={`${detailsPath}?setup=two-step#two-step`}
            variant="outline"
            size="sm"
          >
            {dict.account.twoStepStart}
          </ButtonLink>
        )}
      </section>
      <section
        aria-labelledby="delete-title"
        className="flex max-w-xl flex-col gap-4 border-t border-line pt-8"
      >
        <h2 id="delete-title" className="font-display text-2xl text-onyx">
          {dict.account.deleteTitle}
        </h2>
        <p className="text-[0.9375rem] text-onyx/85">
          {dict.account.deleteIntro}
        </p>
        <p className="text-[0.9375rem] text-onyx/85">
          {dict.account.deleteOrders}
        </p>
        {staff ? (
          <p className="text-[0.9375rem] text-taupe">
            {dict.account.deleteStaff}
          </p>
        ) : (
          <DeleteAccountForm locale={locale} t={dict.account} />
        )}
      </section>
    </div>
  );
}
