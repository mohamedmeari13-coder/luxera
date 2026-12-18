import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AddressLines } from "@/components/account/AddressLines";
import { AddedTaxRows, IncludedTax } from "@/components/checkout/TaxRows";
import { ButtonLink } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { getDb } from "@/db";
import { intlLocale, isLocale } from "@/i18n/config";
import { fill, getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import { privatePage, queryValue } from "@/lib/auth/page-meta";
import { getSession } from "@/lib/auth/session";
import { currentBagId } from "@/lib/bag/session";
import { mailIsAvailable } from "@/lib/mail";
import type { CurrencyCode } from "@/lib/money/currencies";
import { formatMoney } from "@/lib/money/format";
import { customerDocuments } from "@/lib/invoicing/core";
import { orderAccessToken, paidRecently } from "@/lib/orders/access";
import { canView, loadOrder } from "@/lib/orders/core";
import { TrackEvent } from "@/components/analytics/Analytics";
import { OrderAccessKeeper } from "@/components/order/OrderAccessKeeper";
import { orderArrived, orderReviews } from "@/lib/reviews/core";
import { providerNames, type ProviderCode } from "@/lib/payments/capabilities";
import {
  carrierCapabilities,
  isCarrierCode,
  trackingLink,
} from "@/lib/shipping/capabilities";
import { orderShipments } from "@/lib/shipping/core";
import {
  ParcelTracking,
  type ParcelView,
} from "@/components/order/ParcelTracking";

const NUMBER = /^LX-[2-9A-HJ-NP-Z]{6}$/;

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/order/[number]">): Promise<Metadata> {
  const { locale, number } = await params;
  if (!isLocale(locale)) return {};
  return privatePage(fill(getDictionary(locale).order.title, { number }));
}

export default async function OrderPage({
  params,
  searchParams,
}: PageProps<"/[locale]/order/[number]">) {
  const { locale, number } = await params;
  if (!isLocale(locale) || !NUMBER.test(number)) notFound();
  const db = await getDb();
  const order = await loadOrder(db, { number });
  if (!order) notFound();
  const [session, bagId, query] = await Promise.all([
    getSession(),
    currentBagId(),
    searchParams,
  ]);
  const fromAddress = queryValue(query.k) ?? null;
  const access = await orderAccessToken(order.number, fromAddress);
  if (
    !canView(order, {
      userId: session?.customer.id ?? null,
      accessToken: access,
      cartId: bagId ?? null,
    })
  )
    notFound();

  const dict = getDictionary(locale);
  const t = dict.order;
  const arrived = orderArrived(order);
  const reviews = arrived
    ? await orderReviews(
        db,
        order.items.map((item) => item.id),
      )
    : null;
  const reviewWords = {
    pending: dict.reviews.statusPending,
    approved: dict.reviews.statusApproved,
    rejected: dict.reviews.statusRejected,
  };
  // The key rides along only while it is still in this page's address (until the cookie holds it).
  const reviewHref = (itemId: string) =>
    `${localizePath(locale, `/order/${order.number}/review/${itemId}`)}${fromAddress ? `?k=${encodeURIComponent(fromAddress)}` : ""}`;
  // A purchase is reported once, from the browser that paid, while it is fresh.
  const reportPurchase = paidRecently(order.paidAt);
  const documents = (await customerDocuments(db, order.id)).filter(
    (doc) => doc.links?.origin || doc.links?.he || doc.links?.en,
  );
  const parcels: ParcelView[] = (await orderShipments(db, order.id)).map(
    (parcel) => {
      const code = parcel.carrierCode;
      const known = isCarrierCode(code) ? code : null;
      return {
        id: parcel.id,
        isReturn: parcel.isReturn,
        carrierName: known ? carrierCapabilities[known].name : code,
        status: parcel.status,
        trackingNumber: parcel.trackingNumber,
        tracking:
          known && parcel.trackingNumber
            ? trackingLink(known, parcel.trackingNumber)
            : null,
        estimateFrom: parcel.carrierEstimateFrom,
        estimateTo: parcel.carrierEstimateTo,
        deliveredAt: parcel.deliveredAt,
        events: parcel.events.map((event) => ({
          id: event.id,
          status: event.status,
          description: event.source === "manual" ? null : event.description,
          location: event.location,
          occurredAt: event.occurredAt,
        })),
      };
    },
  );
  const currency = order.currencyCode as CurrencyCode;
  const money = (minor: number) => formatMoney(minor, currency, locale);
  const paid = order.paidAt !== null;
  const payment = order.payments.find((p) =>
    ["captured", "partially_refunded", "refunded"].includes(p.status),
  );
  const date = new Intl.DateTimeFormat(intlLocale[locale], {
    dateStyle: "long",
  }).format(order.placedAt);
  const status =
    order.paymentStatus === "refunded"
      ? t.refunded
      : order.paymentStatus === "partially_refunded"
        ? t.partiallyRefunded
        : t.statuses[order.status];

  return (
    <div className="page-gutter pb-24 pt-10 sm:pt-14">
      {fromAddress && <OrderAccessKeeper number={order.number} />}
      {reportPurchase && (
        <TrackEvent
          name="purchase"
          once={`purchase-${order.number}`}
          params={{
            transaction_id: order.number,
            currency: order.currencyCode,
            value: order.totalMinor / 100,
            shipping: order.shippingMinor / 100,
            tax: order.taxMinor / 100,
            items: order.items.map((item) => ({
              item_id: item.sku,
              item_name: item.title,
              price: item.totalMinor / item.quantity / 100,
              quantity: item.quantity,
            })),
          }}
        />
      )}
      <div className="mx-auto flex max-w-[var(--container-page)] flex-col gap-10">
        <header className="flex flex-col gap-3">
          {paid && order.status !== "cancelled" && (
            <p className="font-display text-2xl text-gold-ink">
              {t.thanksTitle}
            </p>
          )}
          <h1 className="font-display text-4xl text-onyx md:text-5xl">
            {fill(t.title, { number: order.number })}
          </h1>
          <p className="text-[0.9375rem] text-taupe">
            {fill(t.placed, { date })}. {status}.
          </p>
        </header>

        {payment?.environment === "test" && (
          <Notice tone="topaz">{t.testOrder}</Notice>
        )}
        {paid ? (
          <p className="max-w-prose text-[0.9375rem] text-onyx/85">
            {t.paid}
            {mailIsAvailable() && (
              <> {fill(t.confirmationSent, { email: order.email })}</>
            )}
          </p>
        ) : order.status === "pending_payment" ? (
          <Notice tone="sapphire">{t.awaiting}</Notice>
        ) : null}

        <div className="grid gap-x-16 gap-y-10 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="flex min-w-0 flex-col gap-12">
            <ParcelTracking
              parcels={parcels}
              locale={locale}
              labels={{
                title: t.trackingTitle,
                parcel: t.parcel,
                returnParcel: t.returnParcel,
                trackingNumber: t.trackingNumber,
                trackDirect: t.trackDirect,
                trackSite: t.trackSite,
                carrierEstimate: t.carrierEstimate,
                carrierEstimateRange: t.carrierEstimateRange,
                deliveredOn: t.deliveredOn,
                history: t.history,
                carrierWords: t.carrierWords,
                statuses: t.parcelStatuses,
              }}
            />
            <section aria-labelledby="items-title" className="min-w-0">
              <h2 id="items-title" className="sr-only">
                {t.items}
              </h2>
              <ul className="divide-y divide-line border-y border-line">
                {order.items.map((item) => (
                  <li
                    key={item.id}
                    className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-start gap-x-5 py-5"
                  >
                    <div className="bg-sand/50">
                      {item.imageKey && (
                        <Image
                          src={item.imageKey}
                          alt=""
                          width={400}
                          height={500}
                          sizes="72px"
                          className="aspect-[4/5] w-full object-cover"
                        />
                      )}
                    </div>
                    <div className="flex min-w-0 flex-col gap-1">
                      <p className="font-display text-xl leading-snug text-onyx">
                        {item.title}
                      </p>
                      {item.variantTitle && (
                        <p className="text-sm text-taupe">
                          {item.variantTitle}
                        </p>
                      )}
                      <p className="text-sm text-taupe">
                        {fill(t.quantity, { count: item.quantity })}
                      </p>
                      {arrived && item.productId && (
                        <p className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
                          {reviews?.get(item.id) && (
                            <span className="text-taupe">
                              {reviewWords[reviews.get(item.id)!.status]}
                            </span>
                          )}
                          <Link
                            href={reviewHref(item.id)}
                            className="text-onyx underline decoration-gold-ink underline-offset-4"
                          >
                            {reviews?.get(item.id)
                              ? dict.reviews.edit
                              : dict.reviews.write}
                          </Link>
                        </p>
                      )}
                    </div>
                    <p className="text-[0.9375rem] tabular-nums text-onyx">
                      {money(item.unitPriceMinor * item.quantity)}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <aside className="flex h-fit flex-col gap-6 bg-ivory p-6">
            <dl className="flex flex-col gap-2 text-[0.9375rem]">
              <div className="flex justify-between gap-4">
                <dt className="text-taupe">{dict.bag.subtotal}</dt>
                <dd className="tabular-nums text-onyx">
                  {money(order.subtotalMinor)}
                </dd>
              </div>
              {order.discountMinor - order.pointsValueMinor > 0 && (
                <div className="flex justify-between gap-4">
                  <dt className="text-taupe">
                    {fill(dict.rewards.codeLine, {
                      code: `\u2066${order.couponCode ?? ""}\u2069`,
                    })}
                  </dt>
                  <dd className="tabular-nums text-onyx">
                    <span dir="ltr">
                      −{money(order.discountMinor - order.pointsValueMinor)}
                    </span>
                  </dd>
                </div>
              )}
              {order.pointsValueMinor > 0 && (
                <div className="flex justify-between gap-4">
                  <dt className="text-taupe">
                    {fill(dict.rewards.pointsLine, {
                      points: String(order.pointsUsed),
                    })}
                  </dt>
                  <dd className="tabular-nums text-onyx">
                    <span dir="ltr">−{money(order.pointsValueMinor)}</span>
                  </dd>
                </div>
              )}
              <div className="flex justify-between gap-4">
                <dt className="text-taupe">{dict.checkout.delivery}</dt>
                <dd className="tabular-nums text-onyx">
                  {order.shippingDiscountMinor > 0 && (
                    <s className="me-2 text-taupe">
                      {money(order.shippingDiscountMinor)}
                    </s>
                  )}
                  {order.shippingMinor === 0
                    ? dict.checkout.free
                    : money(order.shippingMinor)}
                </dd>
              </div>
              {!order.pricesIncludeTax && (
                <AddedTaxRows
                  parts={order.taxBreakdown ?? []}
                  money={money}
                  locale={locale}
                  fallback={dict.checkout.taxFallback}
                />
              )}
              <div className="mt-2 flex items-baseline justify-between gap-4 border-t border-line pt-4">
                <dt className="text-onyx">{dict.checkout.total}</dt>
                <dd className="font-display text-2xl tabular-nums text-onyx">
                  {money(order.totalMinor)}
                </dd>
              </div>
            </dl>
            {order.pricesIncludeTax && (
              <IncludedTax
                parts={order.taxBreakdown ?? []}
                money={money}
                locale={locale}
                fallback={dict.checkout.taxFallback}
                template={dict.checkout.taxIncluded}
              />
            )}
            {order.shippingAddress && (
              <section className="flex flex-col gap-2 border-t border-line pt-5">
                <h2 className="text-sm text-taupe">{t.deliverTo}</h2>
                <AddressLines address={order.shippingAddress} locale={locale} />
              </section>
            )}
            {order.shippingMethod && (
              <section className="flex flex-col gap-1 border-t border-line pt-5">
                <h2 className="text-sm text-taupe">{t.deliveryMethod}</h2>
                <p className="text-[0.9375rem] text-onyx">
                  {order.shippingMethod.label}
                </p>
              </section>
            )}
            {documents.length > 0 && (
              <section className="flex flex-col gap-2 border-t border-line pt-5">
                <h2 className="text-sm text-taupe">{t.documentsTitle}</h2>
                <ul className="flex flex-col gap-1.5">
                  {documents.map((doc) => (
                    <li key={`${doc.kind}-${doc.number}`}>
                      <a
                        href={
                          doc.links?.[doc.lang === "he" ? "he" : "en"] ??
                          doc.links?.origin ??
                          doc.links?.he ??
                          doc.links?.en
                        }
                        target="_blank"
                        rel="noreferrer"
                        className="text-[0.9375rem] text-onyx underline decoration-line underline-offset-4 hover:decoration-onyx"
                      >
                        {fill(
                          t.documentTypes[
                            doc.kind === "credit_note"
                              ? "credit"
                              : doc.documentType === 400
                                ? "receipt"
                                : "invoice"
                          ],
                          { number: doc.number ?? "" },
                        )}
                      </a>
                    </li>
                  ))}
                </ul>
                {documents.some((doc) => doc.environment === "test") && (
                  <p className="text-sm text-garnet">{t.documentsTest}</p>
                )}
                {locale === "ar" && (
                  <p className="text-sm text-taupe">{t.documentsLanguage}</p>
                )}
              </section>
            )}
            {payment && (
              <section className="flex flex-col gap-1 border-t border-line pt-5">
                <h2 className="text-sm text-taupe">{t.paidWith}</h2>
                <p className="text-[0.9375rem] text-onyx">
                  {payment.cardLast4
                    ? fill(t.cardEnding, {
                        brand:
                          payment.cardBrand ??
                          providerNames[payment.provider as ProviderCode],
                        last4: payment.cardLast4,
                      })
                    : providerNames[payment.provider as ProviderCode]}
                </p>
                {payment.installments && payment.installments > 1 && (
                  <p className="text-sm text-taupe">
                    {fill(t.installments, { count: payment.installments })}
                  </p>
                )}
              </section>
            )}
          </aside>
        </div>

        <div className="flex flex-wrap gap-3">
          <ButtonLink href={localizePath(locale, "/shop")} variant="solid">
            {t.continueShopping}
          </ButtonLink>
          {session && order.userId === session.customer.id && (
            <ButtonLink
              href={localizePath(locale, "/account")}
              variant="outline"
            >
              {t.allOrders}
            </ButtonLink>
          )}
        </div>
      </div>
    </div>
  );
}
