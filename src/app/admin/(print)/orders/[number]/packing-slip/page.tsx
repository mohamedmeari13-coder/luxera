import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Paper, PaperAddress } from "@/components/admin/Paper";
import { NoAccess } from "@/components/admin/ui";
import { getDb } from "@/db";
import { paperDate, paperWords } from "@/lib/admin/documents";
import { loadAdminOrder } from "@/lib/admin/orders";
import { shippingSettings } from "@/lib/shipping/core";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";
import { getBrandName } from "@/lib/store-settings";

export const metadata: Metadata = { title: "Packing slip" };

/** What goes in the parcel: pieces and quantities, no prices (gifts included). */
export default async function PackingSlip({
  params,
}: PageProps<"/admin/orders/[number]/packing-slip">) {
  const member = await requireStaff();
  if (!can(member, "orders.view")) return <NoAccess what="orders" />;
  const { number } = await params;
  if (!/^[A-Z0-9-]{4,40}$/i.test(number)) notFound();
  const db = await getDb();
  const data = await loadAdminOrder(db, number.toUpperCase());
  if (!data || !data.order.paidAt) notFound();
  const { order } = data;
  const { locale, t } = paperWords(order.locale);
  const [{ origin }, brand] = await Promise.all([
    shippingSettings(db),
    getBrandName(),
  ]);
  const count = order.items.reduce((sum, item) => sum + item.quantity, 0);
  return (
    <Paper number={order.number} locale={locale}>
      <header className="flex flex-wrap items-start justify-between gap-6 border-b border-line pb-6">
        <div className="flex flex-col gap-1">
          <p className="font-display text-3xl tracking-[0.12em]">{brand}</p>
          {origin && <PaperAddress locale={locale} address={origin} />}
        </div>
        <div className="flex flex-col gap-1 text-end">
          <h1 className="font-display text-2xl">{t.slip}</h1>
          <p>
            {t.order} <span dir="ltr">{order.number}</span>
          </p>
          <p className="text-taupe">
            {t.placed}: {paperDate(locale, order.placedAt)}
          </p>
        </div>
      </header>
      <section className="flex flex-col gap-1">
        <h2 className="text-sm text-taupe">{t.shipTo}</h2>
        <PaperAddress locale={locale} address={order.shippingAddress} />
      </section>
      <table className="w-full border-collapse">
        <thead>
          <tr className="border-b border-onyx text-sm text-taupe">
            <th className="w-16 py-2 text-start font-medium">{t.packed}</th>
            <th className="py-2 text-start font-medium">{t.piece}</th>
            <th className="py-2 text-end font-medium">{t.qty}</th>
          </tr>
        </thead>
        <tbody>
          {order.items.map((item) => (
            <tr key={item.id} className="border-b border-line align-top">
              <td className="py-3">
                <span
                  aria-hidden
                  className="inline-block size-5 border border-onyx"
                />
              </td>
              <td className="py-3 pe-4">
                {item.title}
                <span className="block text-sm text-taupe">
                  {item.variantTitle && `${item.variantTitle}, `}
                  <span dir="ltr">{item.sku}</span>
                </span>
              </td>
              <td className="py-3 text-end text-lg tabular-nums">
                {item.quantity}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-end">
        {t.pieces}: <span className="tabular-nums">{count}</span>
      </p>
      {order.isGift && order.giftMessage && (
        <section className="flex flex-col gap-2 border border-line p-5">
          <h2 className="text-sm text-taupe">{t.giftMessage}</h2>
          <p className="font-display text-xl whitespace-pre-line">
            {order.giftMessage}
          </p>
        </section>
      )}
      <footer className="mt-auto border-t border-line pt-4 text-sm">
        <p>{t.thanks}</p>
      </footer>
    </Paper>
  );
}
