import { desc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { notifications } from "@/db/schema";
import { htmlLang, isLocale } from "@/i18n/config";
import { fill, getDictionary } from "@/i18n/dictionaries";
import { privatePage } from "@/lib/auth/page-meta";
import { LOCAL_OUTBOX, mailIsAvailable, type RenderedMail } from "@/lib/mail";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/dev/outbox">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return privatePage(getDictionary(locale).mail.outboxTitle);
}

/**
 * Developer and test machines only: the account emails the store would have sent, with their links,
 * so sign-up and password reset can be tried without an email provider. A deployed site answers 404.
 */
export default async function OutboxPage({
  params,
}: PageProps<"/[locale]/dev/outbox">) {
  const { locale } = await params;
  if (!isLocale(locale) || !mailIsAvailable()) notFound();
  const dict = getDictionary(locale);
  const rows = await (
    await getDb()
  )
    .select()
    .from(notifications)
    .where(eq(notifications.provider, LOCAL_OUTBOX))
    .orderBy(desc(notifications.createdAt))
    .limit(40);
  const when = new Intl.DateTimeFormat(htmlLang[locale], {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (
    <div className="page-gutter pb-24 pt-10 sm:pt-14">
      <div className="mx-auto flex max-w-2xl flex-col gap-8">
        <header className="flex flex-col gap-2">
          <h1 className="font-display text-4xl text-onyx md:text-5xl">
            {dict.mail.outboxTitle}
          </h1>
          <p className="text-[0.9375rem] text-taupe">{dict.mail.outboxIntro}</p>
        </header>
        {rows.length === 0 ? (
          <p className="text-[0.9375rem] text-taupe">{dict.mail.outboxEmpty}</p>
        ) : (
          <ol className="flex flex-col gap-6">
            {rows.map((row) => {
              const mail = row.payload as Partial<RenderedMail> & {
                text?: string;
                template?: string;
                params?: string[];
                unsubscribe?: { label: string; url: string };
              };
              const mailLocale = isLocale(row.locale) ? row.locale : locale;
              const title =
                row.channel === "email"
                  ? (mail.subject ?? "")
                  : row.channel === "sms"
                    ? dict.mail.outboxSms
                    : fill(dict.mail.outboxWhatsapp, {
                        name: mail.template ?? "",
                      });
              return (
                <li key={row.id}>
                  <article
                    lang={htmlLang[mailLocale]}
                    dir={mailLocale === "en" ? "ltr" : "rtl"}
                    className="flex flex-col gap-3 border border-line bg-ivory p-6"
                  >
                    <header className="flex flex-col gap-1 border-b border-line pb-3">
                      <h2 className="text-lg font-medium text-onyx">{title}</h2>
                      <p className="flex flex-wrap gap-x-4 text-sm text-taupe">
                        <span dir="ltr">
                          {fill(dict.mail.outboxTo, { email: row.recipient })}
                        </span>
                        <time dateTime={row.createdAt.toISOString()}>
                          {when.format(row.createdAt)}
                        </time>
                      </p>
                    </header>
                    {[
                      ...(mail.paragraphs ?? []),
                      ...(mail.details ?? []),
                      ...(mail.text ? mail.text.split("\n") : []),
                      ...(mail.params ?? []),
                    ].map((paragraph, index) => (
                      <p
                        key={`${index}-${paragraph}`}
                        dir="auto"
                        className="whitespace-pre-line text-[0.9375rem] text-onyx/85"
                      >
                        {paragraph}
                      </p>
                    ))}
                    {mail.action?.url && (
                      <a
                        href={mail.action.url}
                        className="self-start bg-onyx px-5 py-3 text-sm text-pearl hover:bg-onyx-soft"
                      >
                        {mail.action.label}
                      </a>
                    )}
                    {mail.unsubscribe?.url && (
                      <a
                        href={mail.unsubscribe.url}
                        className="self-start text-sm text-taupe underline underline-offset-4 hover:text-onyx"
                      >
                        {mail.unsubscribe.label}
                      </a>
                    )}
                  </article>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
}
