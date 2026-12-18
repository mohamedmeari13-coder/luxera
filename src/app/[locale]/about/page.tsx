import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageText } from "@/components/content/PageText";
import { getDb } from "@/db";
import { isLocale } from "@/i18n/config";
import { publishedPage } from "@/lib/content/pages";
import { metaDescription, openGraphLocale, pageAlternates } from "@/lib/seo";

/* About the brand, in the owner's words (written under Store pages in the panel). */

async function load(locale: string) {
  if (!isLocale(locale)) return null;
  return publishedPage(await getDb(), "about", locale);
}

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/about">): Promise<Metadata> {
  const { locale } = await params;
  const page = await load(locale);
  if (!page || !isLocale(locale)) return {};
  return {
    title: page.title,
    description: metaDescription(page.body.replace(/^##\s+/gm, "")),
    alternates: pageAlternates(locale, "/about"),
    openGraph: { title: page.title, ...openGraphLocale(locale) },
  };
}

export default async function AboutPage({
  params,
}: PageProps<"/[locale]/about">) {
  const { locale } = await params;
  const page = await load(locale);
  if (!page) notFound();
  return (
    <article className="page-gutter pb-24 pt-10 sm:pt-14">
      <div className="mx-auto flex max-w-[42rem] flex-col gap-8">
        <h1 className="font-display text-4xl text-onyx md:text-6xl">
          {page.title}
        </h1>
        <hr className="rule-champagne" />
        <PageText body={page.body} />
      </div>
    </article>
  );
}
