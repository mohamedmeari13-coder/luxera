import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { ProductGrid } from "@/components/catalog/ProductGrid";
import { ProductView } from "@/components/catalog/ProductView";
import { ShareLinks } from "@/components/catalog/ShareLinks";
import { ReviewList } from "@/components/reviews/ReviewList";
import { TrackEvent } from "@/components/analytics/Analytics";
import { JsonLd } from "@/components/seo/JsonLd";
import { Accordion } from "@/components/ui/Accordion";
import { Badge } from "@/components/ui/Badge";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { Price } from "@/components/ui/Price";
import { Rating } from "@/components/ui/Rating";
import { getDb } from "@/db";
import { isLocale, locales, type Locale } from "@/i18n/config";
import { fill, getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import {
  ancestorsOf,
  descendantIds,
  getCategories,
} from "@/lib/catalog/categories";
import { listProducts } from "@/lib/catalog/listing";
import { chooseVariant, getProductPage } from "@/lib/catalog/product";
import { categoryPath, productPath } from "@/lib/catalog/shared";
import { env } from "@/lib/env";
import { getDisplayCurrency } from "@/lib/preferences";
import { breadcrumbLd, productLd } from "@/lib/search/structured";
import { getBrandName } from "@/lib/store-settings";
import { productRatings, productReviews } from "@/lib/reviews/core";
import { localizedAlternates, metaDescription } from "@/lib/seo";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/product/[slug]">): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!isLocale(locale)) return {};
  const lookup = await getProductPage(locale, slug, await getDisplayCurrency());
  if (lookup.kind !== "found") return {};
  const { product } = lookup;
  const image = product.images[0];
  return {
    title: product.seoTitle ?? product.title,
    description: metaDescription(product.seoDescription ?? product.description),
    alternates: localizedAlternates(
      locale,
      Object.fromEntries(
        locales.map((code) => [code, `/product/${product.slugs[code]}`]),
      ) as Record<Locale, string>,
    ),
    openGraph:
      image && !image.src.endsWith(".svg")
        ? {
            images: [
              {
                url: image.src,
                width: image.width,
                height: image.height,
                alt: image.alt,
              },
            ],
          }
        : undefined,
  };
}

export default async function ProductPage({
  params,
  searchParams,
}: PageProps<"/[locale]/product/[slug]">) {
  const { locale, slug } = await params;
  if (!isLocale(locale)) notFound();
  const currency = await getDisplayCurrency();
  const lookup = await getProductPage(locale, slug, currency);
  if (lookup.kind === "missing") notFound();
  if (lookup.kind === "moved")
    permanentRedirect(productPath(locale, lookup.slug));
  const { product } = lookup;
  const dict = getDictionary(locale);
  const query = await searchParams;
  const selected = chooseVariant(product, query);

  const categories = await getCategories(locale);
  const primary = categories.find((c) => c.id === product.primaryCategoryId);
  const trail = primary ? [...ancestorsOf(categories, primary), primary] : [];

  const related = await listProducts({
    locale,
    currency,
    scope:
      product.relatedIds.length > 0
        ? { productIds: product.relatedIds }
        : {
            categoryIds: primary ? descendantIds(categories, primary.id) : [],
            excludeIds: [product.id],
          },
    pageSize: 4,
  });

  const db = await getDb();
  const [ratings, reviews] = await Promise.all([
    productRatings(db, [product.id]),
    productReviews(db, product.id),
  ]);
  const rating = ratings.get(product.id) ?? null;

  const onSale = product.variants.some((v) => v.price?.saleMinor != null);
  const prices = Object.fromEntries(
    product.variants.map((variant) => [
      variant.id,
      variant.price ? (
        <div key={variant.id} className="flex flex-col gap-1">
          <Price
            amountMinor={variant.price.amountMinor}
            saleMinor={variant.price.saleMinor}
            currency={variant.price.currency}
            locale={locale}
            dict={dict}
            size="lg"
          />
          {variant.price.converted && (
            <span className="text-xs text-taupe">
              {dict.productPage.convertedNote}
            </span>
          )}
          {variant.price.currency !== currency && (
            <span className="text-xs text-taupe">
              {fill(dict.productPage.shekelNote, { currency })}
            </span>
          )}
        </div>
      ) : null,
    ]),
  );

  const base = env().APP_URL;
  const pageUrl = `${base}${productPath(locale, product.slug)}`;
  const firstPhoto = product.images.find(
    (image) => !image.src.endsWith(".svg"),
  );
  const shareImage = firstPhoto
    ? /^https?:/.test(firstPhoto.src)
      ? firstPhoto.src
      : `${base}${firstPhoto.src}`
    : null;
  const structured = [
    productLd(base, {
      name: product.title,
      description: product.description,
      url: pageUrl,
      sku: product.sku,
      brand: await getBrandName(),
      images: product.images.map((image) => image.src),
      variants: product.variants.map((v) => ({
        sku: v.sku,
        available: v.available,
        price: v.price,
      })),
      rating,
      reviews,
    }),
    breadcrumbLd([
      { name: dict.nav.home, url: `${base}${localizePath(locale, "/")}` },
      ...trail.map((c) => ({
        name: c.name,
        url: `${base}${categoryPath(locale, c.slug)}`,
      })),
      { name: product.title, url: pageUrl },
    ]),
  ];

  const detailRows = [
    ...product.facts.map((fact) => ({ term: fact.name, value: fact.value })),
    { term: dict.productPage.styleCode, value: product.sku },
  ];

  return (
    <div className="page-gutter pb-24 pt-8 sm:pt-10">
      <JsonLd data={structured} />
      {selected.price && (
        <TrackEvent
          name="view_item"
          params={{
            currency: selected.price.currency,
            value:
              (selected.price.saleMinor ?? selected.price.amountMinor) / 100,
            items: [
              {
                item_id: selected.sku,
                item_name: product.title,
                price:
                  (selected.price.saleMinor ?? selected.price.amountMinor) /
                  100,
                quantity: 1,
              },
            ],
          }}
        />
      )}
      <div className="mx-auto max-w-[var(--container-page)]">
        <Breadcrumbs
          label={dict.guide.youAreHere}
          items={[
            { label: dict.nav.home, href: localizePath(locale, "/") },
            ...trail.map((c) => ({
              label: c.name,
              href: categoryPath(locale, c.slug),
            })),
            { label: product.title },
          ]}
        />
        <ProductView
          name={product.title}
          images={product.images}
          options={product.options}
          initialVariantId={selected.id}
          variants={product.variants.map((v) => ({
            id: v.id,
            sku: v.sku,
            values: v.values,
            available: v.available,
            low: v.available > 0 && v.available <= product.lowStockThreshold,
            imageIds: v.imageIds,
            hallmark: v.hallmark,
            priced: v.price !== null,
          }))}
          prices={prices}
          action={productPath(locale, product.slug)}
          labels={{
            pictures: dict.productPage.pictures,
            showPicture: dict.productPage.showPicture,
            inStock: dict.productPage.inStock,
            lowStock: dict.product.lowStock,
            soldOutVariant: dict.productPage.soldOutVariant,
            optionSoldOut: dict.productPage.optionSoldOut,
            update: dict.productPage.showOption,
          }}
          header={
            <div className="flex flex-col gap-3">
              {(product.isNew || onSale) && (
                <div className="flex gap-1.5">
                  {product.isNew && (
                    <Badge tone="outline">{dict.product.new}</Badge>
                  )}
                  {onSale && <Badge tone="garnet">{dict.product.sale}</Badge>}
                </div>
              )}
              <h1 className="font-display text-4xl leading-[1.1] text-onyx sm:text-5xl">
                {product.title}
              </h1>
              {product.subtitle && (
                <p className="text-[1.0625rem] text-taupe">
                  {product.subtitle}
                </p>
              )}
              {rating && (
                <a href="#reviews" className="self-start hover:text-onyx">
                  <Rating
                    value={rating.average}
                    count={rating.count}
                    dict={dict}
                  />
                </a>
              )}
            </div>
          }
          purchase={{
            locale,
            bagHref: localizePath(locale, "/bag"),
            labels: { add: dict.bag.add, viewBag: dict.bag.viewBag },
            tracking: {
              name: product.title,
              variants: Object.fromEntries(
                product.variants.map((v) => [
                  v.id,
                  v.price
                    ? {
                        sku: v.sku,
                        price: (v.price.saleMinor ?? v.price.amountMinor) / 100,
                        currency: v.price.currency,
                      }
                    : null,
                ]),
              ),
            },
          }}
          details={
            <div className="flex flex-col gap-6">
              {product.description && (
                <p className="max-w-[60ch] text-[1.0625rem] leading-relaxed text-onyx/85">
                  {product.description}
                </p>
              )}
              <Accordion
                items={[
                  ...(product.materials
                    ? [
                        {
                          title: dict.productPage.materials,
                          content: <p>{product.materials}</p>,
                          open: true,
                        },
                      ]
                    : []),
                  ...(product.care
                    ? [
                        {
                          title: dict.productPage.care,
                          content: <p>{product.care}</p>,
                        },
                      ]
                    : []),
                  {
                    title: dict.productPage.details,
                    content: (
                      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
                        {detailRows.map((row) => (
                          <div key={row.term} className="contents">
                            <dt className="text-taupe">{row.term}</dt>
                            <dd
                              className="text-onyx"
                              translate={
                                row.term === dict.productPage.styleCode
                                  ? "no"
                                  : undefined
                              }
                            >
                              {row.value}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    ),
                  },
                ]}
              />
              <ShareLinks
                url={pageUrl}
                title={product.title}
                image={shareImage}
                labels={dict.share}
              />
            </div>
          }
        />

        {rating && reviews.length > 0 && (
          <ReviewList
            reviews={reviews}
            summary={rating}
            locale={locale}
            dict={dict}
          />
        )}

        {related.items.length > 0 && (
          <section
            aria-labelledby="related-title"
            className="mt-24 border-t border-line pt-12"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-4">
              <h2
                id="related-title"
                className="font-display text-3xl text-onyx"
              >
                {product.relatedIds.length > 0
                  ? dict.productPage.related
                  : fill(dict.productPage.moreIn, {
                      category: primary?.name ?? "",
                    })}
              </h2>
              {primary && product.relatedIds.length === 0 && (
                <Link
                  href={categoryPath(locale, primary.slug)}
                  className="text-[0.9375rem] text-onyx underline underline-offset-4 hover:text-gold-ink"
                >
                  {primary.name}
                </Link>
              )}
            </div>
            <ProductGrid
              items={related.items}
              locale={locale}
              dict={dict}
              className="mt-8"
            />
          </section>
        )}
      </div>
    </div>
  );
}
