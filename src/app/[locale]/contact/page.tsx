import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ContactForm } from "@/components/content/ContactForm";
import { getDb } from "@/db";
import { isLocale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { getSession } from "@/lib/auth/session";
import { footerAddress } from "@/lib/messages/outbox";
import { openGraphLocale, pageAlternates } from "@/lib/seo";

/* Contact: a form whose messages reach the team in the panel, and the store's address once set. */

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/contact">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = getDictionary(locale).content;
  return {
    title: t.contact,
    description: t.contactIntro,
    alternates: pageAlternates(locale, "/contact"),
    openGraph: { title: t.contact, ...openGraphLocale(locale) },
  };
}

export default async function ContactPage({
  params,
  searchParams,
}: PageProps<"/[locale]/contact">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const query = await searchParams;
  const t = getDictionary(locale).content;
  const [session, address] = await Promise.all([
    getSession(),
    footerAddress(await getDb(), locale),
  ]);
  const order =
    typeof query.order === "string" && /^[A-Za-z0-9-]{1,40}$/.test(query.order)
      ? query.order.toUpperCase()
      : "";
  return (
    <div className="page-gutter pb-24 pt-10 sm:pt-14">
      <div className="mx-auto grid max-w-[var(--container-page)] gap-12 lg:grid-cols-12">
        <header className="flex flex-col gap-4 lg:col-span-4">
          <h1 className="font-display text-4xl text-onyx md:text-5xl">
            {t.contact}
          </h1>
          <p className="text-lg text-taupe">{t.contactIntro}</p>
          {address && (
            <div className="mt-6 flex flex-col gap-1 border-t border-line pt-6">
              <h2 className="text-sm text-taupe">{t.contactAddress}</h2>
              <p className="text-[0.9375rem] text-onyx">{address}</p>
            </div>
          )}
        </header>
        <div className="max-w-2xl lg:col-span-7 lg:col-start-6">
          <ContactForm
            locale={locale}
            t={t}
            initial={{
              name: session
                ? [session.customer.firstName, session.customer.lastName]
                    .filter(Boolean)
                    .join(" ")
                : "",
              email: session?.customer.email ?? "",
              orderNumber: order,
              topic: order ? "order" : "",
            }}
          />
        </div>
      </div>
    </div>
  );
}
