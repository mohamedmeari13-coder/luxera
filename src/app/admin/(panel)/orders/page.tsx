import type { Metadata } from "next";
import Link from "next/link";
import {
  Empty,
  NoAccess,
  PageHeader,
  Pagination,
  Pill,
  countryName,
  dateTime,
  orderStatusTone,
  paymentStatusTone,
  table,
} from "@/components/admin/ui";
import { buttonClasses } from "@/components/ui/Button";
import { getDb } from "@/db";
import * as s from "@/db/schema";
import { money } from "@/lib/admin/format";
import {
  isOrderView,
  listOrders,
  orderCounts,
  orderViews,
  paymentWords,
  showPaymentLabel,
  statusWords,
  type OrderViewKey,
} from "@/lib/admin/orders";
import { israelTime } from "@/lib/admin/parse";
import { cn } from "@/lib/cn";
import { currencyCodes } from "@/lib/money/currencies";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";
import { sql } from "drizzle-orm";

export const metadata: Metadata = { title: "Orders" };

const control =
  "h-10 rounded-[var(--radius-control)] border border-stroke bg-pearl px-3 text-[0.9375rem]";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export default async function OrdersPage({
  searchParams,
}: PageProps<"/admin/orders">) {
  const member = await requireStaff();
  if (!can(member, "orders.view")) return <NoAccess what="orders" />;
  const query = await searchParams;
  const one = (value: string | string[] | undefined) =>
    typeof value === "string" ? value : "";
  const q = one(query.q).slice(0, 100);
  const view: OrderViewKey = isOrderView(one(query.view))
    ? (one(query.view) as OrderViewKey)
    : "all";
  const country = /^[A-Z]{2}$/.test(one(query.country))
    ? one(query.country)
    : "";
  const currency = (currencyCodes as readonly string[]).includes(
    one(query.currency),
  )
    ? one(query.currency)
    : "";
  const from = DAY.test(one(query.from)) ? one(query.from) : "";
  const to = DAY.test(one(query.to)) ? one(query.to) : "";
  const toEnd = to ? israelTime(`${to}T00:00`, "To") : null;
  const db = await getDb();
  const [list, counts, countries] = await Promise.all([
    listOrders(db, {
      q,
      view,
      country: country || undefined,
      currency: currency || undefined,
      from: from
        ? (israelTime(`${from}T00:00`, "From") ?? undefined)
        : undefined,
      to: toEnd ? new Date(toEnd.getTime() + 86_400_000) : undefined,
      page: Number(one(query.page)) || 1,
    }),
    orderCounts(db),
    db
      .selectDistinct({
        code: sql<string>`${s.orders.shippingAddress}->>'countryCode'`,
      })
      .from(s.orders)
      .then((rows) =>
        rows
          .map((row) => row.code)
          .filter(Boolean)
          .sort(),
      ),
  ]);
  const filtered = Boolean(q || country || currency || from || to);
  const href = (p: number, v: OrderViewKey = view) => {
    const params = new URLSearchParams();
    if (v !== "all") params.set("view", v);
    if (q) params.set("q", q);
    if (country) params.set("country", country);
    if (currency) params.set("currency", currency);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    if (p > 1) params.set("page", String(p));
    const text = params.toString();
    return text ? `/admin/orders?${text}` : "/admin/orders";
  };
  const counted: Partial<Record<OrderViewKey, number>> = counts;

  return (
    <>
      <PageHeader
        title="Orders"
        description="Payments are confirmed by the payment provider, never by hand. Sent and delivered follow the parcels."
      />
      <nav aria-label="Show" className="flex flex-wrap gap-1">
        {(Object.keys(orderViews) as OrderViewKey[]).map((key) => (
          <Link
            key={key}
            href={href(1, key)}
            aria-current={key === view ? "page" : undefined}
            className={cn(
              "inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm",
              key === view
                ? "bg-onyx text-pearl"
                : "text-taupe hover:bg-sand/60 hover:text-onyx",
            )}
          >
            {orderViews[key]}
            {counted[key] ? (
              <span className="tabular-nums opacity-80">{counted[key]}</span>
            ) : null}
          </Link>
        ))}
      </nav>
      <form
        role="search"
        action="/admin/orders"
        className="flex flex-wrap items-end gap-3"
      >
        {view !== "all" && <input type="hidden" name="view" value={view} />}
        <label className="flex min-w-60 flex-1 flex-col gap-1 text-sm font-medium">
          Search
          <input
            name="q"
            type="search"
            defaultValue={q}
            placeholder="Order number, name, email, phone or tracking number"
            className={control}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Country
          <select name="country" defaultValue={country} className={control}>
            <option value="">All</option>
            {countries.map((code) => (
              <option key={code} value={code}>
                {countryName(code)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Currency
          <select name="currency" defaultValue={currency} className={control}>
            <option value="">All</option>
            {currencyCodes.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          From
          <input
            name="from"
            type="date"
            defaultValue={from}
            className={control}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          To
          <input name="to" type="date" defaultValue={to} className={control} />
        </label>
        <button
          type="submit"
          className={buttonClasses("outline", "sm", "h-10")}
        >
          Show
        </button>
        {filtered && (
          <Link
            href={
              view === "all" ? "/admin/orders" : `/admin/orders?view=${view}`
            }
            className="h-10 content-center text-sm text-taupe underline underline-offset-4"
          >
            Clear filters
          </Link>
        )}
      </form>
      <p className="text-sm text-taupe">
        {list.total} {list.total === 1 ? "order" : "orders"}. Times in Israel
        time.
      </p>
      {list.rows.length === 0 ? (
        <Empty>
          {filtered || view !== "all"
            ? "No orders match."
            : "No orders yet. They appear here as soon as a customer reaches the payment step."}
        </Empty>
      ) : (
        <div className={table.wrap}>
          <table className={table.table}>
            <thead className={table.head}>
              <tr>
                <th className={table.th}>Order</th>
                <th className={table.th}>Customer</th>
                <th className={table.th}>Country</th>
                <th className={cn(table.th, "text-right")}>Pieces</th>
                <th className={cn(table.th, "text-right")}>Total</th>
                <th className={table.th}>Status</th>
              </tr>
            </thead>
            <tbody>
              {list.rows.map((row) => (
                <tr key={row.id} className={table.row}>
                  <td className={table.td}>
                    <Link
                      href={`/admin/orders/${row.number}`}
                      className={table.link}
                    >
                      {row.number}
                    </Link>
                    <span className="block text-sm whitespace-nowrap text-taupe">
                      {dateTime.format(row.placedAt)}
                    </span>
                  </td>
                  <td className={table.td}>
                    {row.name ?? "—"}
                    <span className="block text-sm text-taupe">
                      {row.email}
                    </span>
                  </td>
                  <td className={table.td}>{countryName(row.country)}</td>
                  <td className={table.num}>{row.pieces}</td>
                  <td className={table.num}>
                    {money(row.totalMinor, row.currency)}
                  </td>
                  <td className={table.td}>
                    <span className="flex flex-wrap gap-1.5">
                      <Pill tone={orderStatusTone[row.status]}>
                        {statusWords[row.status] ?? row.status}
                      </Pill>
                      {showPaymentLabel(row.paymentStatus) && (
                        <Pill tone={paymentStatusTone[row.paymentStatus]}>
                          {paymentWords[row.paymentStatus] ?? row.paymentStatus}
                        </Pill>
                      )}
                      {row.owes && (
                        <Pill tone="garnet">Money to give back</Pill>
                      )}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination page={list.page} pages={list.pages} href={(p) => href(p)} />
    </>
  );
}
