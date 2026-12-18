import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PageText } from "@/components/content/PageText";
import { JsonLd } from "@/components/seo/JsonLd";
import { getDb } from "@/db";
import { htmlLang, intlLocale, isLocale, type Locale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import {
  publishedArticle,
  publishedArticleLanguages,
  publishedArticles,
  type ArticleKind,
} from "@/lib/content/articles";
import { sectionLanguages } from "@/lib/content/cached";
import { env } from "@/lib/env";
import { metaDescription, openGraphLocale, pageAlternates } from "@/lib/seo";
import { articleLd, breadcrumbLd } from "@/lib/search/structured";
import { getBrandName } from "@/lib/store-settings";

/*
 * The journal and the guides, shop side: a list (the newest article large, the rest in a column)
 * and the article itself. A list with nothing published is a 404, so empty pages are never shown
 * or indexed. Something written only in other languages (reached by the language menu or a shared
 * link) leads to this language's list, or its home page, instead of a dead end.
 */

const sectionKey = { journal: "journal", guide: "guides" } as const;

export const sectionPath: Record<ArticleKind, string> = {
  journal: "/journal",
  guide: "/guides",
};

const longDate = (locale: Locale, at: Date) =>
  new Intl.DateTimeFormat(intlLocale[locale], {
    dateStyle: "long",
    timeZone: "Asia/Jerusalem",
  }).format(at);

function sectionWords(kind: ArticleKind, locale: Locale) {
  const t = getDictionary(locale).content;
  return kind === "journal"
    ? { title: t.journal, intro: t.journalIntro, all: t.allJournal }
    : { title: t.guides, intro: t.guidesIntro, all: t.allGuides };
}

export async function articleListMetadata(
  kind: ArticleKind,
  locale: string,
): Promise<Metadata> {
  if (!isLocale(locale)) return {};
  const languages = await sectionLanguages(sectionKey[kind]);
  // Nothing here in this language: the page redirects or is a 404, without this section's title.
  if (!languages.includes(locale)) return {};
  const words = sectionWords(kind, locale);
  return {
    title: words.title,
    description: words.intro,
    alternates: pageAlternates(locale, sectionPath[kind], languages),
    openGraph: { title: words.title, ...openGraphLocale(locale) },
  };
}

export async function ArticleList({
  kind,
  locale,
}: {
  kind: ArticleKind;
  locale: string;
}) {
  if (!isLocale(locale)) notFound();
  const articles = await publishedArticles(await getDb(), kind, locale);
  if (articles.length === 0) {
    if ((await sectionLanguages(sectionKey[kind])).length > 0)
      redirect(localizePath(locale, "/"));
    notFound();
  }
  const words = sectionWords(kind, locale);
  const t = getDictionary(locale).content;
  const [lead, ...rest] = articles;
  const href = (slug: string) =>
    localizePath(locale, `${sectionPath[kind]}/${slug}`);
  return (
    <div className="page-gutter pb-24 pt-10 sm:pt-14">
      <div className="mx-auto flex max-w-[var(--container-page)] flex-col gap-12">
        <header className="flex max-w-2xl flex-col gap-3">
          <h1 className="font-display text-4xl text-onyx md:text-5xl">
            {words.title}
          </h1>
          <p className="text-lg text-taupe">{words.intro}</p>
        </header>
        <hr className="rule-champagne" />
        <article className="grid gap-8 md:grid-cols-12 md:items-center">
          {lead!.coverMediaId && (
            <Link
              href={href(lead!.slug)}
              tabIndex={-1}
              aria-hidden
              className="block md:col-span-7"
            >
              <Image
                src={`/media/${lead!.coverMediaId}`}
                alt=""
                width={1600}
                height={1000}
                sizes="(min-width: 768px) 58vw, 100vw"
                className="aspect-[16/10] w-full bg-sand object-cover"
                loading="eager"
                fetchPriority="high"
              />
            </Link>
          )}
          <div
            className={
              lead!.coverMediaId
                ? "flex flex-col gap-4 md:col-span-5"
                : "flex max-w-2xl flex-col gap-4 md:col-span-12"
            }
          >
            <p className="text-sm text-taupe">
              {longDate(locale, lead!.publishedAt!)}
            </p>
            <h2 className="font-display text-3xl leading-tight text-onyx md:text-4xl">
              <Link
                href={href(lead!.slug)}
                className="underline-offset-6 hover:underline"
              >
                {lead!.title}
              </Link>
            </h2>
            {lead!.excerpt && (
              <p className="text-lg leading-relaxed text-taupe">
                {lead!.excerpt}
              </p>
            )}
            <Link
              href={href(lead!.slug)}
              className="w-fit text-[0.9375rem] text-onyx underline decoration-gold-ink underline-offset-6"
            >
              {t.read}
            </Link>
          </div>
        </article>
        {rest.length > 0 && (
          <ul className="grid gap-x-10 gap-y-12 border-t border-line pt-12 sm:grid-cols-2 lg:grid-cols-3">
            {rest.map((article) => (
              <li key={article.id}>
                <article className="flex flex-col gap-3">
                  {article.coverMediaId && (
                    <Link href={href(article.slug)} tabIndex={-1} aria-hidden>
                      <Image
                        src={`/media/${article.coverMediaId}`}
                        alt=""
                        width={800}
                        height={500}
                        sizes="(min-width: 1024px) 30vw, (min-width: 640px) 45vw, 100vw"
                        className="aspect-[16/10] w-full bg-sand object-cover"
                      />
                    </Link>
                  )}
                  <p className="text-sm text-taupe">
                    {longDate(locale, article.publishedAt!)}
                  </p>
                  <h2 className="font-display text-2xl leading-snug text-onyx">
                    <Link
                      href={href(article.slug)}
                      className="underline-offset-6 hover:underline"
                    >
                      {article.title}
                    </Link>
                  </h2>
                  {article.excerpt && (
                    <p className="leading-relaxed text-taupe">
                      {article.excerpt}
                    </p>
                  )}
                </article>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

async function loadArticle(kind: ArticleKind, locale: string, slug: string) {
  if (!isLocale(locale)) return null;
  return publishedArticle(await getDb(), kind, slug, locale);
}

export async function articleMetadata(
  kind: ArticleKind,
  locale: string,
  slug: string,
): Promise<Metadata> {
  const found = await loadArticle(kind, locale, slug);
  if (!found || !isLocale(locale)) return {};
  const { article, text, languages } = found;
  const description = metaDescription(
    text.seoDescription ?? text.excerpt ?? text.body.replace(/^##\s+/gm, ""),
  );
  const image = article.coverMediaId
    ? `${env().APP_URL}/media/${article.coverMediaId}`
    : undefined;
  return {
    title: text.seoTitle ?? text.title,
    description,
    alternates: pageAlternates(
      locale,
      `${sectionPath[kind]}/${article.slug}`,
      languages,
    ),
    openGraph: {
      type: "article",
      title: text.title,
      description,
      publishedTime: article.publishedAt?.toISOString(),
      modifiedTime: article.updatedAt.toISOString(),
      ...(image && { images: [image] }),
      ...openGraphLocale(locale),
    },
  };
}

export async function ArticleView({
  kind,
  locale,
  slug,
}: {
  kind: ArticleKind;
  locale: string;
  slug: string;
}) {
  if (!isLocale(locale)) notFound();
  const found = await loadArticle(kind, locale, slug);
  if (!found) {
    const elsewhere = await publishedArticleLanguages(
      await getDb(),
      kind,
      slug,
    );
    if (elsewhere.length > 0) {
      const listed = (await sectionLanguages(sectionKey[kind])).includes(
        locale,
      );
      redirect(localizePath(locale, listed ? sectionPath[kind] : "/"));
    }
    notFound();
  }
  const { article, text } = found;
  const words = sectionWords(kind, locale);
  const dict = getDictionary(locale);
  const base = env().APP_URL;
  const url = `${base}${localizePath(locale, `${sectionPath[kind]}/${article.slug}`)}`;
  const brand = await getBrandName();
  return (
    <article className="page-gutter pb-24 pt-10 sm:pt-14">
      <JsonLd
        data={[
          articleLd({
            kind,
            headline: text.title,
            description: text.excerpt,
            url,
            image: article.coverMediaId
              ? `${base}/media/${article.coverMediaId}`
              : null,
            published: article.publishedAt!,
            modified: article.updatedAt,
            language: htmlLang[locale],
            publisher: brand,
          }),
          breadcrumbLd([
            { name: dict.nav.home, url: `${base}${localizePath(locale, "/")}` },
            {
              name: words.title,
              url: `${base}${localizePath(locale, sectionPath[kind])}`,
            },
            { name: text.title, url },
          ]),
        ]}
      />
      <div className="mx-auto flex max-w-[var(--container-page)] flex-col gap-10">
        <header className="mx-auto flex w-full max-w-[42rem] flex-col gap-4">
          <Link
            href={localizePath(locale, sectionPath[kind])}
            className="w-fit text-sm text-taupe underline decoration-line underline-offset-4 hover:text-onyx"
          >
            {words.all}
          </Link>
          <h1 className="font-display text-4xl leading-tight text-onyx md:text-5xl">
            {text.title}
          </h1>
          <p className="text-sm text-taupe">
            <time dateTime={article.publishedAt!.toISOString()}>
              {longDate(locale, article.publishedAt!)}
            </time>
          </p>
          {text.excerpt && (
            <p className="text-xl leading-relaxed text-taupe">{text.excerpt}</p>
          )}
        </header>
        {article.coverMediaId && (
          <Image
            src={`/media/${article.coverMediaId}`}
            alt=""
            width={2000}
            height={1250}
            sizes="(min-width: 1280px) 1200px, 100vw"
            className="aspect-[16/10] w-full bg-sand object-cover"
            loading="eager"
            fetchPriority="high"
          />
        )}
        <div className="mx-auto w-full max-w-[42rem]">
          <PageText body={text.body} />
        </div>
      </div>
    </article>
  );
}
