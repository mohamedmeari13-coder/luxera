import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Paper, PaperAddress } from "@/components/admin/Paper";
import { NoAccess } from "@/components/admin/ui";
import { getDb } from "@/db";
import { paperDate, paperWords } from "@/lib/admin/documents";
import { providerName } from "@/lib/admin/format";
import { loadAdminOrder } from "@/lib/admin/orders";
import { formatMoney } from "@/lib/money/format";
import { isCurrencyCode } from "@/lib/money/currencies";
import { shippingSettings } from "@/lib/shipping/core";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";
import { getBrandName } from "@/lib/store-settings";

export const metadata: Metadata = { title: "Order summary" };

export default async function OrderSummaryPaper({
  params,
}: PageProps<"/admin/orders/[number]/invoice">) {
  const member = await requireStaff();
  if (!can(member, "orders.view")) return <NoAccess what="orders" />;
  const { number } = await params;
  if (!/^[A-Z0-9-]{4,40}$/i.test(number)) notFound();
  const db = await getDb();
  const data = await loadAdminOrder(db, number.toUpperCase());
  if (!data || !data.order.paidAt) notFound();
  const { order } = data;
  const { locale, t } = paperWords(order.locale);
  const currency = order.currencyCode;
  if (!isCurrencyCode(currency)) notFound();
  const m = (minor: number) => formatMoney(minor, currency, locale);
  const [{ origin }, brand] = await Promise.all([
    shippingSettings(db),
    getBrandName(),
  ]);
  const taken = data.payments.filter((p) => p.capturedMinor > 0);
  const rows: Array<[string, string]> = [
    [t.subtotal, m(order.subtotalMinor)],
    ...(order.discountMinor
      ? [
          [
            order.couponCode
              ? `${t.discount} (${order.couponCode})`
              : t.discount,
            m(-order.discountMinor),
          ] as [string, string],
        ]
      : []),
    [t.delivery, m(order.shippingMinor)],
    ...(order.taxMinor && !order.pricesIncludeTax
      ? [[t.tax, m(order.taxMinor)] as [string, string]]
      : []),
    ...(order.dutyMinor
      ? [[t.duties, m(order.dutyMinor)] as [string, string]]
      : []),
  ];
  return (
    <Paper
      number={order.number}
      locale={locale}
      notice={
        origin
          ? "Not a tax invoice: tax documents come from Morning (see Tax documents on the order)."
          : "Add the store's address in Settings, Shipping to print it here. Not a tax invoice."
      }
    >
      <header className="flex flex-wrap items-start justify-between gap-6 border-b border-line pb-6">
        <div className="flex flex-col gap-1">
          <p className="font-display text-3xl tracking-[0.12em]">{brand}</p>
          {origin && <PaperAddress locale={locale} address={origin} />}
          {origin?.email && <span dir="ltr">{origin.email}</span>}
        </div>
        <div className="flex flex-col gap-1 text-end">
          <h1 className="font-display text-2xl">{t.summary}</h1>
          <p>
            {t.order} <span dir="ltr">{order.number}</span>
          </p>
          <p className="text-taupe">
            {t.placed}: {paperDate(locale, order.placedAt)}
          </p>
          <p className="text-taupe">
            {t.paid}: {paperDate(locale, order.paidAt!)}
          </p>
        </div>
      </header>
      <section className="grid gap-6 sm:grid-cols-2 print:grid-cols-2">
        <div className="flex flex-col gap-1">
          <h2 className="text-sm text-taupe">{t.billTo}</h2>
          <PaperAddress
            locale={locale}
            address={order.billingAddress ?? order.shippingAddress}
          />
          <span dir="ltr" className="text-start">
            {order.email}
          </span>
        </div>
        <div className="flex flex-col gap-1">
          <h2 className="text-sm text-taupe">{t.shipTo}</h2>
          <PaperAddress locale={locale} address={order.shippingAddress} />
        </div>
      </section>
      <table className="w-full border-collapse">
        <thead>
          <tr className="border-b border-onyx text-sm text-taupe">
            <th className="py-2 text-start font-medium">{t.piece}</th>
            <th className="py-2 text-end font-medium">{t.price}</th>
            <th className="py-2 text-end font-medium">{t.qty}</th>
            <th className="py-2 text-end font-medium">{t.total}</th>
          </tr>
        </thead>
        <tbody>
          {order.items.map((item) => (
            <tr key={item.id} className="border-b border-line align-top">
              <td className="py-2.5 pe-4">
                {item.title}
                <span className="block text-sm text-taupe">
                  {item.variantTitle && `${item.variantTitle}, `}
                  <span dir="ltr">{item.sku}</span>
                </span>
              </td>
              <td className="py-2.5 text-end tabular-nums">
                {m(item.unitPriceMinor)}
              </td>
              <td className="py-2.5 text-end tabular-nums">{item.quantity}</td>
              <td className="py-2.5 text-end tabular-nums">
                {m(item.unitPriceMinor * item.quantity)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="ms-auto grid w-full max-w-80 grid-cols-[1fr_auto] gap-x-8 gap-y-1.5">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-taupe">{label}</dt>
            <dd className="text-end tabular-nums">{value}</dd>
          </div>
        ))}
        <dt className="border-t border-onyx pt-2 font-medium">
          {t.grandTotal}
        </dt>
        <dd className="border-t border-onyx pt-2 text-end font-medium tabular-nums">
          {m(order.totalMinor)}
        </dd>
        {order.taxMinor > 0 && order.pricesIncludeTax && (
          <>
            <dt className="text-sm text-taupe">{t.taxIncluded}</dt>
            <dd className="text-end text-sm text-taupe tabular-nums">
              {m(order.taxMinor)}
            </dd>
          </>
        )}
        {data.money.refunded > 0 && (
          <>
            <dt className="text-taupe">{t.refunded}</dt>
            <dd className="text-end tabular-nums">{m(-data.money.refunded)}</dd>
          </>
        )}
      </dl>
      {taken.length > 0 && (
        <p>
          <span className="text-taupe">{t.paidWith}: </span>
          {taken
            .map((p) =>
              [
                providerName(p.provider),
                p.cardBrand && p.cardLast4
                  ? `${p.cardBrand.toUpperCase()} •••• ${p.cardLast4}`
                  : null,
              ]
                .filter(Boolean)
                .join(", "),
            )
            .join("; ")}
        </p>
      )}
      <footer className="mt-auto flex flex-col gap-1 border-t border-line pt-4 text-sm">
        <p>{t.thanks}</p>
        {(origin?.email || origin?.phone) && (
          <p className="text-taupe">
            {t.contact}{" "}
            <span dir="ltr">
              {[origin.email, origin.phone].filter(Boolean).join(", ")}
            </span>
          </p>
        )}
        <p className="text-taupe">{t.notTax}</p>
      </footer>
    </Paper>
  );
}
