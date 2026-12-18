import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PageText } from "@/components/content/PageText";
import { getDb } from "@/db";
import { isLocale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import { sectionLanguages } from "@/lib/content/cached";
import { publishedFaq } from "@/lib/content/faq";
import { openGraphLocale, pageAlternates } from "@/lib/seo";

/*
 * Questions and answers, by topic. Each answer opens in place. With none published in this language
 * the page leads to the language's home page (when other languages have some) or is a 404.
 */

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/faq">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const languages = await sectionLanguages("faq");
  if (!languages.includes(locale)) return {};
  const t = getDictionary(locale).content;
  return {
    title: t.faq,
    description: t.faqIntro,
    alternates: pageAlternates(locale, "/faq", languages),
    openGraph: { title: t.faq, ...openGraphLocale(locale) },
  };
}

export default async function FaqPage({ params }: PageProps<"/[locale]/faq">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const groups = await publishedFaq(await getDb(), locale);
  if (groups.length === 0) {
    if ((await sectionLanguages("faq")).length > 0)
      redirect(localizePath(locale, "/"));
    notFound();
  }
  const t = getDictionary(locale).content;
  return (
    <div className="page-gutter pb-24 pt-10 sm:pt-14">
      <div className="mx-auto grid max-w-[var(--container-page)] gap-12 lg:grid-cols-12">
        <header className="flex flex-col gap-4 lg:col-span-4">
          <h1 className="font-display text-4xl text-onyx md:text-5xl">
            {t.faq}
          </h1>
          <p className="text-lg text-taupe">{t.faqIntro}</p>
          {groups.length > 1 && (
            <nav aria-label={t.faq} className="mt-4 hidden lg:block">
              <ul className="flex flex-col gap-2 text-[0.9375rem]">
                {groups.map((group) => (
                  <li key={group.topic}>
                    <a
                      href={`#${group.topic}`}
                      className="text-onyx/80 underline-offset-4 hover:text-onyx hover:underline"
                    >
                      {t.faqTopics[group.topic]}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          )}
        </header>
        <div className="flex flex-col gap-14 lg:col-span-8">
          {groups.map((group) => (
            <section
              key={group.topic}
              id={group.topic}
              aria-labelledby={`${group.topic}-title`}
              className="flex scroll-mt-24 flex-col gap-2"
            >
              <h2
                id={`${group.topic}-title`}
                className="font-display text-2xl text-onyx"
              >
                {t.faqTopics[group.topic]}
              </h2>
              <ul className="flex flex-col border-t border-line">
                {group.items.map((item) => (
                  <li key={item.id} className="border-b border-line">
                    <details className="group">
                      <summary className="flex cursor-pointer list-none items-start justify-between gap-6 py-5 text-[1.0625rem] text-onyx [&::-webkit-details-marker]:hidden">
                        <span>{item.question}</span>
                        <span
                          aria-hidden
                          className="mt-0.5 text-xl leading-none text-gold-ink transition-transform group-open:rotate-45 motion-reduce:transition-none"
                        >
                          +
                        </span>
                      </summary>
                      <div className="max-w-[60ch] pb-6">
                        <PageText body={item.answer} />
                      </div>
                    </details>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <p className="text-[1.0625rem] text-onyx">
            {t.faqMore}{" "}
            <Link
              href={localizePath(locale, "/contact")}
              className="underline decoration-gold-ink underline-offset-6"
            >
              {t.faqWrite}
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
