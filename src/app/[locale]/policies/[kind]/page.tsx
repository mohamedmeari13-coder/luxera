import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { intlLocale, isLocale } from "@/i18n/config";
import { fill, getDictionary } from "@/i18n/dictionaries";
import { PageText } from "@/components/content/PageText";
import { isPolicyKind, publishedPage } from "@/lib/content/pages";
import { metaDescription, openGraphLocale, pageAlternates } from "@/lib/seo";

/*
 * A store policy page (terms, privacy, shipping, returns, cookies), in the owner's own words. It
 * exists only once published in all three languages; until then the address is a 404.
 */

async function load(locale: string, kind: string) {
  if (!isLocale(locale) || !isPolicyKind(kind)) return null;
  return publishedPage(await getDb(), kind, locale);
}

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/policies/[kind]">): Promise<Metadata> {
  const { locale, kind } = await params;
  const page = await load(locale, kind);
  if (!page || !isLocale(locale)) return {};
  return {
    title: page.title,
    description: metaDescription(page.body.replace(/^##\s+/gm, "")),
    alternates: pageAlternates(locale, `/policies/${kind}`),
    openGraph: { title: page.title, ...openGraphLocale(locale) },
  };
}

export default async function PolicyPage({
  params,
}: PageProps<"/[locale]/policies/[kind]">) {
  const { locale, kind } = await params;
  const page = await load(locale, kind);
  if (!page || !isLocale(locale)) notFound();
  const dict = getDictionary(locale);
  const updated = new Intl.DateTimeFormat(intlLocale[locale], {
    dateStyle: "long",
    timeZone: "Asia/Jerusalem",
  }).format(page.updatedAt);
  return (
    <article className="page-gutter pb-24 pt-10 sm:pt-14">
      <div className="mx-auto flex max-w-[42rem] flex-col gap-6">
        <header className="flex flex-col gap-3 border-b border-line pb-6">
          <h1 className="font-display text-4xl text-onyx md:text-5xl">
            {page.title}
          </h1>
          <p className="text-sm text-taupe">
            {fill(dict.pages.updated, { date: updated })}
          </p>
        </header>
        <PageText body={page.body} />
      </div>
    </article>
  );
}
