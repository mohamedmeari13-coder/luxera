import { Rating } from "@/components/ui/Rating";
import { intlLocale, type Locale } from "@/i18n/config";
import { fill, type Dictionary } from "@/i18n/dictionaries";

type Review = {
  id: string;
  rating: number;
  title: string | null;
  body: string;
  authorName: string;
  locale: string;
  createdAt: Date;
};

const SHOWN = 6;

/** Approved reviews of a piece; the first few open, the rest one press away (no script needed). */
export function ReviewList({
  reviews,
  summary,
  locale,
  dict,
}: {
  reviews: Review[];
  summary: { average: number; count: number };
  locale: Locale;
  dict: Dictionary;
}) {
  const t = dict.reviews;
  const date = new Intl.DateTimeFormat(intlLocale[locale], {
    dateStyle: "medium",
  });
  const item = (review: Review) => (
    <li key={review.id} className="flex flex-col gap-2 py-6">
      <Rating value={review.rating} dict={dict} />
      {review.title && (
        <p
          lang={review.locale}
          dir="auto"
          className="font-display text-xl leading-snug text-onyx"
        >
          {review.title}
        </p>
      )}
      <p
        lang={review.locale}
        dir="auto"
        className="max-w-[65ch] whitespace-pre-line text-[0.9375rem] leading-relaxed text-onyx/85"
      >
        {review.body}
      </p>
      <p className="text-sm text-taupe">
        <span dir="auto">{review.authorName}</span>, {t.verified},{" "}
        {date.format(review.createdAt)}
      </p>
    </li>
  );
  const first = reviews.slice(0, SHOWN);
  const rest = reviews.slice(SHOWN);
  return (
    <section
      id="reviews"
      aria-labelledby="reviews-title"
      className="mt-24 scroll-mt-24 border-t border-line pt-12"
    >
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2">
        <h2 id="reviews-title" className="font-display text-3xl text-onyx">
          {t.title}
        </h2>
        <Rating value={summary.average} count={summary.count} dict={dict} />
      </div>
      <ul className="mt-4 divide-y divide-line">{first.map(item)}</ul>
      {rest.length > 0 && (
        <details className="group">
          <summary className="cursor-pointer py-4 text-[0.9375rem] text-onyx underline decoration-gold-ink underline-offset-4 group-open:hidden">
            {fill(t.allReviews, { count: summary.count })}
          </summary>
          <ul className="divide-y divide-line border-t border-line">
            {rest.map(item)}
          </ul>
        </details>
      )}
    </section>
  );
}
