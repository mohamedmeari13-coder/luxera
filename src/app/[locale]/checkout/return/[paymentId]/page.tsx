import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { AutoRefresh } from "@/components/checkout/AutoRefresh";
import { ButtonLink } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { getDb } from "@/db";
import { orders, payments } from "@/db/schema";
import { isLocale } from "@/i18n/config";
import { fill, getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import { privatePage, queryValue } from "@/lib/auth/page-meta";
import { getSession } from "@/lib/auth/session";
import { currentBagId } from "@/lib/bag/session";
import { canView } from "@/lib/orders/core";
import { providerNames, type ProviderCode } from "@/lib/payments/capabilities";
import { isProviderCode, refreshPayment } from "@/lib/payments/core";
import { onOrderPaid, resolver } from "@/lib/payments/service";
import { countAttempt } from "@/lib/security/rate-limit";

/*
 * Where the customer lands after the payment page. Arriving here proves nothing: the page asks the
 * provider, server to server, where the payment stands, and shows the order only once the provider
 * has confirmed it (or the webhook already did).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/checkout/return/[paymentId]">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return privatePage(getDictionary(locale).payment.checkingTitle);
}

export default async function PaymentReturnPage({
  params,
  searchParams,
}: PageProps<"/[locale]/checkout/return/[paymentId]">) {
  const { locale, paymentId } = await params;
  if (!isLocale(locale) || !UUID.test(paymentId)) notFound();
  const query = await searchParams;
  const token = queryValue(query.k) ?? null;
  const result = queryValue(query.result);
  const db = await getDb();
  const [found] = await db
    .select({ payment: payments, order: orders })
    .from(payments)
    .innerJoin(orders, eq(orders.id, payments.orderId))
    .where(eq(payments.id, paymentId));
  if (!found || !isProviderCode(found.payment.provider)) notFound();
  const [session, bagId] = await Promise.all([getSession(), currentBagId()]);
  if (
    !canView(found.order, {
      userId: session?.customer.id ?? null,
      accessToken: token,
      cartId: bagId ?? null,
    })
  )
    notFound();

  const provider = providerNames[found.payment.provider as ProviderCode];
  let status = found.payment.status;
  const open = ["created", "pending", "requires_action"].includes(status);
  if (open) {
    const limit = await countAttempt(db, `pay-check:${paymentId}`, 40, 600);
    if (limit.allowed) {
      try {
        status = await refreshPayment(db, paymentId, resolver, {
          onPaid: onOrderPaid(db),
        });
      } catch (error) {
        console.error(`[payments] return check for ${provider} failed`, error);
      }
    }
  }

  const [order] = await db
    .select({
      status: orders.status,
      paymentStatus: orders.paymentStatus,
      number: orders.number,
    })
    .from(orders)
    .where(eq(orders.id, found.order.id));
  const orderHref = `${localizePath(locale, `/order/${order!.number}`)}${token ? `?k=${encodeURIComponent(token)}` : ""}`;
  if (order!.paymentStatus === "paid" || status === "captured")
    redirect(orderHref);

  const t = getDictionary(locale).payment;
  const checkout = localizePath(locale, "/checkout");
  const stillOpen = ["created", "pending", "requires_action"].includes(status);

  if (order!.status === "expired" || order!.status === "cancelled")
    return (
      <Outcome title={t.expiredTitle}>
        <p>{t.expired}</p>
        <ButtonLink href={localizePath(locale, "/bag")} variant="solid">
          {getDictionary(locale).checkout.editBag}
        </ButtonLink>
      </Outcome>
    );
  if (status === "failed" || (stillOpen && result === "fail"))
    return (
      <Outcome title={t.failedTitle}>
        <Notice tone="garnet">{fill(t.failed, { provider })}</Notice>
        <ButtonLink href={checkout} variant="solid">
          {t.tryAgain}
        </ButtonLink>
      </Outcome>
    );
  if (
    status === "cancelled" ||
    status === "expired" ||
    (stillOpen && result === "cancel")
  )
    return (
      <Outcome title={t.cancelledTitle}>
        <p>{t.cancelled}</p>
        <ButtonLink href={checkout} variant="solid">
          {t.tryAgain}
        </ButtonLink>
      </Outcome>
    );

  return (
    <Outcome title={t.checkingTitle}>
      <p role="status">
        {waitedLong(found.payment.createdAt)
          ? fill(t.pendingLong, { provider })
          : fill(t.checking, { provider })}
      </p>
      <AutoRefresh />
      <ButtonLink
        href={`${localizePath(locale, `/checkout/return/${paymentId}`)}${token ? `?k=${encodeURIComponent(token)}` : ""}`}
        variant="outline"
      >
        {t.checkAgain}
      </ButtonLink>
    </Outcome>
  );
}

/** Ten minutes after the payment page opened, the wording changes from "checking" to "not yet confirmed". */
function waitedLong(startedAt: Date): boolean {
  return Date.now() - startedAt.getTime() > 10 * 60_000;
}

function Outcome({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="page-gutter pb-24 pt-10 sm:pt-14">
      <div className="mx-auto flex max-w-xl flex-col items-start gap-6 text-[0.9375rem] text-onyx/85">
        <h1 className="font-display text-4xl text-onyx md:text-5xl">{title}</h1>
        {children}
      </div>
    </div>
  );
}
