import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Paper, PaperAddress } from "@/components/admin/Paper";
import { NoAccess, countryName } from "@/components/admin/ui";
import { getDb } from "@/db";
import { paperDate } from "@/lib/admin/documents";
import { loadAdminOrder } from "@/lib/admin/orders";
import { formatMoney } from "@/lib/money/format";
import { isCurrencyCode } from "@/lib/money/currencies";
import { shippingSettings } from "@/lib/shipping/core";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";
import { getBrandName } from "@/lib/store-settings";
import { storeCountry, taxSettings } from "@/lib/tax/settings";

export const metadata: Metadata = { title: "Customs invoice" };

/*
 * A commercial invoice for customs, in English (the language customs papers are read in): who sends
 * and receives, each piece with its tariff number, country of origin, weight and value, the
 * terms of delivery and the tax numbers that let foreign VAT already collected be recognised.
 * Carriers that book through their own system print their own customs data; this paper goes in the
 * parcel or to the carrier when one is asked for.
 */

export default async function CustomsPaper({
  params,
}: PageProps<"/admin/orders/[number]/customs">) {
  const member = await requireStaff();
  if (!can(member, "orders.view")) return <NoAccess what="orders" />;
  const { number } = await params;
  if (!/^[A-Z0-9-]{4,40}$/i.test(number)) notFound();
  const db = await getDb();
  const data = await loadAdminOrder(db, number.toUpperCase());
  if (!data || !data.order.paidAt) notFound();
  const { order } = data;
  const currency = order.currencyCode;
  if (!isCurrencyCode(currency)) notFound();
  const [{ origin }, brand, { business }, home] = await Promise.all([
    shippingSettings(db),
    getBrandName(),
    taxSettings(db),
    storeCountry(db),
  ]);
  const to = order.shippingAddress;
  if (!to || to.countryCode === home) notFound();
  const m = (minor: number) => formatMoney(minor, currency, "en");
  const goodsMinor = order.items.reduce(
    (sum, item) => sum + item.totalMinor,
    0,
  );
  const grams = order.items.reduce(
    (sum, item) => sum + (item.weightGrams ?? 0) * item.quantity,
    0,
  );
  const missing = order.items.filter(
    (item) => !item.hsCode || !item.countryOfOrigin || !item.weightGrams,
  );
  const scheme = (order.taxBreakdown ?? []).find(
    (part) => part.scheme === "eu_ioss" || part.scheme === "uk_low_value",
  )?.scheme;
  const facts: Array<[string, string]> = [
    ["Invoice date", paperDate("en", order.paidAt!)],
    ["Order", order.number],
    ["Currency", currency],
    [
      "Terms of delivery",
      order.incoterm === "DDP"
        ? "DDP: duties and taxes paid by the sender"
        : "DAP: duties and taxes paid by the receiver",
    ],
    ["Reason for export", "Sale of goods"],
    ...(business
      ? ([
          ["Sender's tax number", business.taxId],
          ...(scheme === "eu_ioss" && business.iossNumber
            ? [["IOSS number (EU VAT paid)", business.iossNumber]]
            : []),
          ...(scheme === "uk_low_value" && business.ukVatNumber
            ? [["UK VAT number (UK VAT paid)", business.ukVatNumber]]
            : []),
        ] as Array<[string, string]>)
      : []),
  ];
  return (
    <Paper
      number={order.number}
      locale="en"
      notice={
        missing.length
          ? `${missing.length} piece${missing.length === 1 ? "" : "s"} lack a tariff number, origin or weight: add them on the product page before printing.`
          : !business
            ? "Add the business details in Settings, Tax to print the tax number."
            : undefined
      }
    >
      <header className="flex flex-wrap items-start justify-between gap-6 border-b border-line pb-6">
        <div className="flex flex-col gap-1">
          <p className="font-display text-3xl tracking-[0.12em]">{brand}</p>
          {business && <p>{business.legalName}</p>}
        </div>
        <div className="flex flex-col gap-1 text-end">
          <h1 className="font-display text-2xl">Commercial invoice</h1>
          <p className="text-taupe">For customs</p>
        </div>
      </header>
      <section className="grid gap-6 sm:grid-cols-2 print:grid-cols-2">
        <div className="flex flex-col gap-1">
          <h2 className="text-sm text-taupe">Sender (exporter)</h2>
          {origin ? (
            <PaperAddress locale="en" address={origin} />
          ) : (
            <p className="text-garnet">No store address yet.</p>
          )}
          {origin?.phone && <span dir="ltr">{origin.phone}</span>}
        </div>
        <div className="flex flex-col gap-1">
          <h2 className="text-sm text-taupe">Receiver (importer)</h2>
          <PaperAddress locale="en" address={to} />
          {to.phone && <span dir="ltr">{to.phone}</span>}
          <span dir="ltr">{order.email}</span>
        </div>
      </section>
      <dl className="grid grid-cols-[minmax(10rem,auto)_1fr] gap-x-6 gap-y-1.5">
        {facts.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-taupe">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-onyx text-taupe">
            <th className="py-2 pe-3 text-start font-medium">Description</th>
            <th className="py-2 pe-3 text-start font-medium">HS code</th>
            <th className="py-2 pe-3 text-start font-medium">Origin</th>
            <th className="py-2 pe-3 text-end font-medium">Qty</th>
            <th className="py-2 pe-3 text-end font-medium">Weight</th>
            <th className="py-2 pe-3 text-end font-medium">Unit value</th>
            <th className="py-2 text-end font-medium">Value</th>
          </tr>
        </thead>
        <tbody>
          {order.items.map((item) => (
            <tr key={item.id} className="border-b border-line align-top">
              <td className="py-2 pe-3">
                {item.title}
                {item.variantTitle && `, ${item.variantTitle}`}
                <span className="block text-taupe">{item.sku}</span>
              </td>
              <td className="py-2 pe-3 tabular-nums">
                {item.hsCode ?? <span className="text-garnet">Missing</span>}
              </td>
              <td className="py-2 pe-3">
                {item.countryOfOrigin ? (
                  countryName(item.countryOfOrigin)
                ) : (
                  <span className="text-garnet">Missing</span>
                )}
              </td>
              <td className="py-2 pe-3 text-end tabular-nums">
                {item.quantity}
              </td>
              <td className="py-2 pe-3 text-end tabular-nums">
                {item.weightGrams ? (
                  `${item.weightGrams * item.quantity} g`
                ) : (
                  <span className="text-garnet">Missing</span>
                )}
              </td>
              <td className="py-2 pe-3 text-end tabular-nums">
                {/* The value declared is what was paid, after any discount. */}
                {m(Math.round(item.totalMinor / item.quantity))}
              </td>
              <td className="py-2 text-end tabular-nums">
                {m(item.totalMinor)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="ms-auto grid w-full max-w-96 grid-cols-[1fr_auto] gap-x-8 gap-y-1.5">
        <dt className="text-taupe">Pieces</dt>
        <dd className="text-end tabular-nums">
          {order.items.reduce((sum, item) => sum + item.quantity, 0)}
        </dd>
        <dt className="text-taupe">Net weight of the goods</dt>
        <dd className="text-end tabular-nums">{grams} g</dd>
        <dt className="text-taupe">Delivery charged</dt>
        <dd className="text-end tabular-nums">{m(order.shippingMinor)}</dd>
        <dt className="border-t border-onyx pt-2 font-medium">
          Declared value of the goods
        </dt>
        <dd className="border-t border-onyx pt-2 text-end font-medium tabular-nums">
          {m(goodsMinor)}
        </dd>
      </dl>
      <footer className="mt-auto flex flex-col gap-6 border-t border-line pt-4 text-sm">
        <p>
          I declare that the information on this invoice is true and correct,
          and that the goods are of the origin shown.
        </p>
        <div className="grid grid-cols-2 gap-8">
          <p className="border-t border-onyx pt-2 text-taupe">
            Name and signature
          </p>
          <p className="border-t border-onyx pt-2 text-taupe">Date</p>
        </div>
      </footer>
    </Paper>
  );
}
