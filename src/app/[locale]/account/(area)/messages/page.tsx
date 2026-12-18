import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { OffersForm, PhoneForm } from "@/components/account/MessageForms";
import { getDb } from "@/db";
import { isLocale } from "@/i18n/config";
import { fill, getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import { privatePage } from "@/lib/auth/page-meta";
import { requireCustomer } from "@/lib/auth/session";
import { preferencesOf } from "@/lib/messages/consent";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/account/messages">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return privatePage(getDictionary(locale).messages.title);
}

/** What the customer hears from the store, and how: order updates, phone, news and offers. */
export default async function MessagesPage({
  params,
}: PageProps<"/[locale]/account/messages">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { customer } = await requireCustomer(
    locale,
    localizePath(locale, "/account/messages"),
  );
  const dict = getDictionary(locale);
  const t = dict.messages;
  const prefs = await preferencesOf(await getDb(), customer.id);
  if (!prefs) notFound();
  const phone = prefs.phone.number;
  return (
    <div className="flex max-w-xl flex-col gap-12">
      <header className="flex flex-col gap-4">
        <h1 className="font-display text-4xl text-onyx md:text-5xl">
          {t.title}
        </h1>
        <p className="text-[0.9375rem] text-onyx/85">
          {fill(t.intro, { email: prefs.email.address })}
        </p>
      </header>
      <section
        aria-labelledby="orders-title"
        className="flex flex-col gap-3 border-t border-line pt-8"
      >
        <h2 id="orders-title" className="font-display text-2xl text-onyx">
          {t.ordersTitle}
        </h2>
        <p className="text-[0.9375rem] text-onyx/85">{t.ordersBody}</p>
      </section>
      <section
        aria-labelledby="phone-title"
        className="flex flex-col gap-4 border-t border-line pt-8"
      >
        <h2 id="phone-title" className="font-display text-2xl text-onyx">
          {t.phoneTitle}
        </h2>
        {!phone ? (
          <p className="text-[0.9375rem] text-onyx/85">
            {t.phoneNone}{" "}
            <Link
              href={localizePath(locale, "/account/details")}
              className="text-onyx underline decoration-line underline-offset-4 hover:decoration-gold-ink"
            >
              {dict.account.detailsTitle}
            </Link>
          </p>
        ) : (
          <>
            <p className="text-[0.9375rem] text-onyx/85">
              {fill(
                prefs.phone.verified ? t.phoneConfirmed : t.phoneUnconfirmed,
                { phone: `⁦${phone}⁩` },
              )}
            </p>
            {!prefs.phone.verified && <PhoneForm locale={locale} t={t} />}
          </>
        )}
      </section>
      <section
        aria-labelledby="offers-title"
        className="flex flex-col gap-4 border-t border-line pt-8"
      >
        <h2 id="offers-title" className="font-display text-2xl text-onyx">
          {t.offersTitle}
        </h2>
        <p className="text-[0.9375rem] text-onyx/85">{t.offersBody}</p>
        <OffersForm
          locale={locale}
          t={t}
          initial={{
            email: prefs.email.marketing,
            sms: prefs.sms,
            whatsapp: prefs.whatsapp,
          }}
          phoneConfirmed={prefs.phone.verified}
          emailConfirmed={customer.emailVerified}
        />
      </section>
    </div>
  );
}
