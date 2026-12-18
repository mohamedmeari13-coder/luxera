import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ReviewForm } from "@/components/reviews/ReviewForm";
import { getDb } from "@/db";
import { isLocale } from "@/i18n/config";
import { fill, getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import { privatePage, queryValue } from "@/lib/auth/page-meta";
import { getSession } from "@/lib/auth/session";
import { currentBagId } from "@/lib/bag/session";
import { orderAccessToken } from "@/lib/orders/access";
import { canView, loadOrder } from "@/lib/orders/core";
import { orderArrived, orderReviews } from "@/lib/reviews/core";

const NUMBER = /^LX-[2-9A-HJ-NP-Z]{6}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/order/[number]/review/[item]">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return privatePage(getDictionary(locale).reviews.write);
}

/** Writing (or changing) the review of one piece from an order that arrived. */
export default async function ReviewPage({
  params,
  searchParams,
}: PageProps<"/[locale]/order/[number]/review/[item]">) {
  const { locale, number, item: itemId } = await params;
  if (!isLocale(locale) || !NUMBER.test(number) || !UUID.test(itemId))
    notFound();
  const db = await getDb();
  const order = await loadOrder(db, { number });
  if (!order) notFound();
  const [session, bagId, query] = await Promise.all([
    getSession(),
    currentBagId(),
    searchParams,
  ]);
  const access = await orderAccessToken(order.number, queryValue(query.k));
  if (
    !canView(order, {
      userId: session?.customer.id ?? null,
      accessToken: access,
      cartId: bagId ?? null,
    })
  )
    notFound();
  const item = order.items.find((line) => line.id === itemId);
  if (!item || !item.productId) notFound();

  const dict = getDictionary(locale);
  const t = dict.reviews;
  const orderHref = localizePath(locale, `/order/${order.number}`);
  const existing = (await orderReviews(db, [item.id])).get(item.id);
  const status = existing
    ? {
        pending: t.statusPending,
        approved: t.statusApproved,
        rejected: t.statusRejected,
      }[existing.status]
    : null;

  return (
    <div className="page-gutter pb-24 pt-12 sm:pt-16">
      <div className="mx-auto flex max-w-xl flex-col gap-8">
        <div className="flex items-start gap-5">
          {item.imageKey && (
            <Image
              src={item.imageKey}
              alt=""
              width={400}
              height={500}
              sizes="80px"
              className="aspect-[4/5] w-20 shrink-0 bg-sand/50 object-cover"
            />
          )}
          <div className="flex flex-col gap-2">
            <h1 className="font-display text-4xl leading-[1.1] text-onyx">
              {fill(t.pageTitle, { piece: item.title })}
            </h1>
            {item.variantTitle && (
              <p className="text-sm text-taupe">{item.variantTitle}</p>
            )}
          </div>
        </div>
        {orderArrived(order) ? (
          <>
            <p className="text-[0.9375rem] leading-relaxed text-onyx/85">
              {t.intro}
            </p>
            {status && <p className="text-sm text-taupe">{status}</p>}
            <ReviewForm
              locale={locale}
              number={order.number}
              item={item.id}
              access={queryValue(query.k) ?? null}
              backHref={orderHref}
              initial={{
                rating: existing?.rating ?? 0,
                title: existing?.title ?? "",
                body: existing?.body ?? "",
                authorName:
                  existing?.authorName ?? session?.customer.name ?? "",
              }}
              labels={{
                rating: t.ratingLabel,
                stars: t.starLabels,
                title: t.titleLabel,
                body: t.bodyLabel,
                bodyHint: t.bodyHint,
                name: t.nameLabel,
                nameHint: t.nameHint,
                optional: dict.forms.optional,
                submit: t.submit,
                back: t.backToOrder,
              }}
            />
          </>
        ) : (
          <p className="text-[0.9375rem] text-onyx/85">{t.notYet}</p>
        )}
        <Link
          href={orderHref}
          className="self-start text-[0.9375rem] text-onyx underline decoration-line underline-offset-4 hover:decoration-gold-ink"
        >
          {t.backToOrder}
        </Link>
      </div>
    </div>
  );
}
