/*
 * Structured data (schema.org) for search engines. Only facts the page itself shows go in: the
 * price and stock a visitor sees, and a rating only when published reviews exist. Nothing is
 * invented to look better in search results.
 */

type Crumb = { name: string; url: string };

const absolute = (base: string, src: string) =>
  /^https?:\/\//.test(src)
    ? src
    : `${base}${src.startsWith("/") ? "" : "/"}${src}`;

/** Amounts are stored in minor units; every store currency has two decimals. */
const decimal = (minor: number) => (minor / 100).toFixed(2);

export function organizationLd(input: {
  name: string;
  url: string;
  logo?: string;
  profiles: string[];
  email?: string | null;
  phone?: string | null;
}) {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: input.name,
    url: input.url,
    ...(input.logo && { logo: input.logo }),
    ...(input.profiles.length > 0 && { sameAs: input.profiles }),
    ...((input.email || input.phone) && {
      contactPoint: {
        "@type": "ContactPoint",
        contactType: "customer service",
        ...(input.email && { email: input.email }),
        ...(input.phone && { telephone: input.phone }),
      },
    }),
  };
}

export function websiteLd(input: {
  name: string;
  url: string;
  language: string;
  searchUrl: string;
}) {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: input.name,
    url: input.url,
    inLanguage: input.language,
    potentialAction: {
      "@type": "SearchAction",
      target: {
        "@type": "EntryPoint",
        urlTemplate: `${input.searchUrl}?q={search_term_string}`,
      },
      "query-input": "required name=search_term_string",
    },
  };
}

export function breadcrumbLd(crumbs: Crumb[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((crumb, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: crumb.name,
      item: crumb.url,
    })),
  };
}

/** A journal article or guide. */
export function articleLd(facts: {
  kind: "journal" | "guide";
  headline: string;
  description: string | null;
  url: string;
  image: string | null;
  published: Date;
  modified: Date;
  language: string;
  publisher: string;
}) {
  return {
    "@context": "https://schema.org",
    "@type": facts.kind === "journal" ? "BlogPosting" : "Article",
    headline: facts.headline.slice(0, 110),
    ...(facts.description && { description: facts.description }),
    ...(facts.image && { image: [facts.image] }),
    datePublished: facts.published.toISOString(),
    dateModified: facts.modified.toISOString(),
    inLanguage: facts.language,
    mainEntityOfPage: facts.url,
    author: { "@type": "Organization", name: facts.publisher },
    publisher: { "@type": "Organization", name: facts.publisher },
  };
}

export type ProductFacts = {
  name: string;
  description: string | null;
  url: string;
  sku: string;
  brand: string;
  images: string[];
  variants: Array<{
    sku: string;
    available: number;
    price: {
      amountMinor: number;
      saleMinor: number | null;
      currency: string;
    } | null;
  }>;
  rating: { average: number; count: number } | null;
  reviews: Array<{
    rating: number;
    title: string | null;
    body: string;
    authorName: string;
    createdAt: Date;
  }>;
};

export function productLd(base: string, p: ProductFacts) {
  const images = p.images
    .filter((src) => !src.endsWith(".svg"))
    .map((src) => absolute(base, src));
  const offers = p.variants
    .filter((v) => v.price !== null)
    .map((v) => ({
      "@type": "Offer",
      sku: v.sku,
      url: p.url,
      price: decimal(v.price!.saleMinor ?? v.price!.amountMinor),
      priceCurrency: v.price!.currency,
      availability:
        v.available > 0
          ? "https://schema.org/InStock"
          : "https://schema.org/OutOfStock",
      itemCondition: "https://schema.org/NewCondition",
    }));
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: p.name,
    ...(p.description && { description: p.description }),
    sku: p.sku,
    brand: { "@type": "Brand", name: p.brand },
    ...(images.length > 0 && { image: images }),
    ...(offers.length > 0 && { offers }),
    ...(p.rating &&
      p.rating.count > 0 && {
        aggregateRating: {
          "@type": "AggregateRating",
          ratingValue: p.rating.average,
          reviewCount: p.rating.count,
          bestRating: 5,
          worstRating: 1,
        },
        review: p.reviews.slice(0, 5).map((review) => ({
          "@type": "Review",
          author: { "@type": "Person", name: review.authorName },
          datePublished: review.createdAt.toISOString().slice(0, 10),
          ...(review.title && { name: review.title }),
          reviewBody: review.body,
          reviewRating: {
            "@type": "Rating",
            ratingValue: review.rating,
            bestRating: 5,
            worstRating: 1,
          },
        })),
      }),
  };
}
