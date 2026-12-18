import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Hallmark } from "@/components/brand/Hallmark";
import { Wordmark } from "@/components/brand/Wordmark";
import { ProductGrid } from "@/components/catalog/ProductGrid";
import { HomeBanners } from "@/components/content/HomeBanners";
import { JsonLd } from "@/components/seo/JsonLd";
import { getDb } from "@/db";
import { ButtonLink } from "@/components/ui/Button";
import { htmlLang, isLocale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import { brandGuideIsOpen } from "@/lib/brand-guide";
import {
  descendantIds,
  getCategories,
  getMenuCategories,
} from "@/lib/catalog/categories";
import { getCollections } from "@/lib/catalog/collections";
import { listProducts } from "@/lib/catalog/listing";
import { liveBanners } from "@/lib/content/banners";
import { categoryPath, collectionPath } from "@/lib/catalog/shared";
import { env } from "@/lib/env";
import { getDisplayCurrency } from "@/lib/preferences";
import { getSearchSettings } from "@/lib/search/settings";
import { organizationLd, websiteLd } from "@/lib/search/structured";
import { getBrandName } from "@/lib/store-settings";

/*
 * Home: the foil wordmark, the owner's banners, then the ways into the shop (categories, what is
 * new, the featured collection) and what the purity stamps mean. Each part hides itself while it has nothing to show.
 */
export default async function HomePage({ params }: PageProps<"/[locale]">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const dict = getDictionary(locale);
  const [brandName, currency, menu, all, collections, banners] =
    await Promise.all([
      getBrandName(),
      getDisplayCurrency(),
      getMenuCategories(locale),
      getCategories(locale),
      getCollections(locale),
      getDb().then((db) => liveBanners(db, locale)),
    ]);

  const featured = collections.find((c) => c.isFeatured) ?? collections[0];
  const [newest, collectionItems, ...covers] = await Promise.all([
    listProducts({ locale, currency, scope: {}, sort: "newest", pageSize: 4 }),
    featured
      ? listProducts({
          locale,
          currency,
          scope: { collectionId: featured.id },
          pageSize: 3,
        })
      : null,
    ...menu.map((c) =>
      listProducts({
        locale,
        currency,
        scope: { categoryIds: descendantIds(all, c.id) },
        pageSize: 1,
      }),
    ),
  ]);
  const tiles = menu.map((category, index) => ({
    category,
    image: covers[index]?.items[0]?.image ?? null,
  }));
  const stocked = newest.total > 0;

  const stamps = [
    { mark: "925", text: dict.home.stamp925 },
    { mark: "18K", text: dict.home.stamp18k },
    { mark: "14K", text: dict.home.stamp14k },
    { mark: "316L", text: dict.home.stamp316l },
  ];

  const base = env().APP_URL;
  const { profiles } = await getSearchSettings();

  return (
    <>
      <JsonLd
        data={[
          organizationLd({
            name: brandName,
            url: base,
            logo: `${base}/icon.svg`,
            profiles,
          }),
          websiteLd({
            name: brandName,
            url: `${base}${localizePath(locale, "/")}`,
            language: htmlLang[locale],
            searchUrl: `${base}${localizePath(locale, "/search")}`,
          }),
        ]}
      />
      <section className="page-gutter pb-16 pt-12 sm:pb-20 sm:pt-16">
        <div className="mx-auto w-full max-w-[var(--container-page)]">
          <h1 className="flex justify-center">
            <Wordmark
              name={brandName}
              tone="foil"
              sweep
              tracking={0.18}
              className="text-[clamp(3rem,11vw,9rem)]"
            />
          </h1>
          <hr className="rule-champagne mt-8 sm:mt-12" />
          <div className="mt-8 grid gap-8 sm:mt-12 md:grid-cols-12 md:items-end">
            <p className="font-display text-3xl leading-[1.15] text-onyx md:col-span-7 md:text-4xl">
              {dict.home.headline}
            </p>
            <div className="flex flex-col items-start gap-6 md:col-span-4 md:col-start-9">
              <p className="max-w-[36ch] text-lg leading-relaxed text-taupe">
                {dict.home.intro}
              </p>
              <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
                {stocked && (
                  <ButtonLink href={localizePath(locale, "/shop")}>
                    {dict.home.shopCta}
                  </ButtonLink>
                )}
                {brandGuideIsOpen() && (
                  <ButtonLink
                    href={localizePath(locale, "/brand")}
                    variant="quiet"
                  >
                    {dict.home.brandGuide}
                  </ButtonLink>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      <HomeBanners banners={banners} locale={locale} />

      {tiles.length > 0 && (
        <section
          aria-labelledby="home-categories"
          className="page-gutter pb-20 sm:pb-28"
        >
          <div className="mx-auto max-w-[var(--container-page)]">
            <h2
              id="home-categories"
              className="font-display text-3xl text-onyx sm:text-4xl"
            >
              {dict.home.categoriesTitle}
            </h2>
            <ul className="mt-8 grid grid-cols-2 gap-x-4 gap-y-8 sm:mt-10 sm:gap-x-6 md:grid-cols-3">
              {tiles.map(({ category, image }) => (
                <li key={category.id}>
                  <Link
                    href={categoryPath(locale, category.slug)}
                    className="group block"
                  >
                    <div className="aspect-[4/3] overflow-hidden bg-sand">
                      {image && (
                        <Image
                          src={image.src}
                          alt=""
                          width={image.width}
                          height={image.height}
                          sizes="(min-width: 768px) 30vw, 50vw"
                          className="h-full w-full object-cover object-[50%_55%]"
                        />
                      )}
                    </div>
                    <p className="mt-3 font-display text-xl text-onyx underline decoration-transparent underline-offset-[6px] transition-[text-decoration-color] duration-300 group-hover:decoration-champagne sm:text-2xl">
                      {category.name}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {newest.items.length > 0 && (
        <section
          aria-labelledby="home-new"
          className="page-gutter pb-20 sm:pb-28"
        >
          <div className="mx-auto max-w-[var(--container-page)] border-t border-line pt-12">
            <div className="flex flex-wrap items-baseline justify-between gap-4">
              <h2
                id="home-new"
                className="font-display text-3xl text-onyx sm:text-4xl"
              >
                {dict.home.newTitle}
              </h2>
              <Link
                href={`${localizePath(locale, "/shop")}?sort=newest`}
                className="text-[0.9375rem] text-onyx underline decoration-champagne underline-offset-[6px] hover:decoration-onyx"
              >
                {dict.home.newAll}
              </Link>
            </div>
            <ProductGrid
              items={newest.items}
              locale={locale}
              dict={dict}
              className="mt-10"
            />
          </div>
        </section>
      )}

      {featured && collectionItems && collectionItems.items.length > 0 && (
        <section
          aria-labelledby="home-collection"
          className="page-gutter bg-onyx py-16 text-pearl sm:py-24"
        >
          <div className="mx-auto grid max-w-[var(--container-page)] gap-10 lg:grid-cols-12 lg:items-end lg:gap-14">
            <div className="flex flex-col items-start gap-5 lg:col-span-4">
              <h2
                id="home-collection"
                className="font-display text-4xl leading-[1.1] sm:text-5xl"
              >
                {featured.title}
              </h2>
              {featured.description && (
                <p className="max-w-[40ch] text-[1.0625rem] leading-relaxed text-pearl/75">
                  {featured.description}
                </p>
              )}
              <Link
                href={collectionPath(locale, featured.slug)}
                className="mt-2 text-[0.9375rem] text-pearl underline decoration-champagne underline-offset-[6px] hover:decoration-pearl"
              >
                {dict.home.collectionLink}
              </Link>
            </div>
            <ul className="grid grid-cols-3 gap-3 sm:gap-5 lg:col-span-8">
              {collectionItems.items.map((item) => (
                <li key={item.id}>
                  <Link href={item.href} className="group block">
                    <div className="aspect-[4/5] overflow-hidden bg-sand">
                      {item.image && (
                        <Image
                          src={item.image.src}
                          alt=""
                          width={item.image.width}
                          height={item.image.height}
                          sizes="(min-width: 1024px) 20vw, 33vw"
                          className="h-full w-full object-cover"
                        />
                      )}
                    </div>
                    <p className="mt-3 font-display text-base text-pearl underline decoration-transparent underline-offset-[6px] transition-[text-decoration-color] duration-300 group-hover:decoration-champagne sm:text-lg">
                      {item.title}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {stocked && (
        <section
          aria-labelledby="home-stamps"
          className="page-gutter py-20 sm:py-28"
        >
          <div className="mx-auto grid max-w-[var(--container-page)] gap-10 md:grid-cols-12">
            <div className="md:col-span-4">
              <h2
                id="home-stamps"
                className="font-display text-3xl text-onyx sm:text-4xl"
              >
                {dict.home.hallmarksTitle}
              </h2>
              <p className="mt-4 max-w-[36ch] text-[1.0625rem] leading-relaxed text-taupe">
                {dict.home.hallmarksIntro}
              </p>
            </div>
            <dl className="grid gap-x-10 gap-y-8 sm:grid-cols-2 md:col-span-7 md:col-start-6">
              {stamps.map((stamp) => (
                <div
                  key={stamp.mark}
                  className="flex items-start gap-4 border-t border-line pt-5"
                >
                  <dt className="shrink-0">
                    <span aria-hidden="true">
                      <Hallmark mark={stamp.mark} meaning={stamp.mark} />
                    </span>
                    <span className="sr-only" translate="no">
                      {stamp.mark}
                    </span>
                  </dt>
                  <dd className="text-[0.9375rem] leading-relaxed text-onyx/85">
                    {stamp.text}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </section>
      )}
    </>
  );
}
