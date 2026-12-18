import type { Metadata } from "next";
import Link from "next/link";
import {
  Empty,
  NoAccess,
  PageHeader,
  Pagination,
  Pill,
  dateOnly,
  table,
} from "@/components/admin/ui";
import { buttonClasses } from "@/components/ui/Button";
import { getDb } from "@/db";
import {
  isSegment,
  listCustomers,
  segments,
  type Segment,
} from "@/lib/admin/customers";
import { money } from "@/lib/admin/format";
import { cn } from "@/lib/cn";
import { baseCurrency } from "@/lib/money/currencies";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Customers" };

export default async function CustomersPage({
  searchParams,
}: PageProps<"/admin/customers">) {
  const member = await requireStaff();
  if (!can(member, "customers.view")) return <NoAccess what="customers" />;
  const query = await searchParams;
  const one = (value: string | string[] | undefined) =>
    typeof value === "string" ? value : "";
  const q = one(query.q).slice(0, 100);
  const segment: Segment = isSegment(one(query.segment))
    ? (one(query.segment) as Segment)
    : "all";
  const list = await listCustomers(await getDb(), {
    q,
    segment,
    page: Number(one(query.page)) || 1,
  });
  const href = (p: number, seg: Segment = segment) => {
    const params = new URLSearchParams();
    if (seg !== "all") params.set("segment", seg);
    if (q) params.set("q", q);
    if (p > 1) params.set("page", String(p));
    const text = params.toString();
    return text ? `/admin/customers?${text}` : "/admin/customers";
  };
  return (
    <>
      <PageHeader
        title="Customers"
        description={`Shop accounts (staff are not listed). Spending counts paid orders in ${baseCurrency}, at the rate of the day each order was placed.`}
      />
      <nav aria-label="Groups" className="flex flex-wrap gap-1">
        {(Object.keys(segments) as Segment[]).map((key) => (
          <Link
            key={key}
            href={href(1, key)}
            aria-current={key === segment ? "page" : undefined}
            className={cn(
              "rounded-full px-3 py-1 text-sm",
              key === segment
                ? "bg-onyx text-pearl"
                : "text-taupe hover:bg-sand/60 hover:text-onyx",
            )}
          >
            {segments[key]}
          </Link>
        ))}
      </nav>
      <form
        role="search"
        action="/admin/customers"
        className="flex flex-wrap items-end gap-3"
      >
        {segment !== "all" && (
          <input type="hidden" name="segment" value={segment} />
        )}
        <label className="flex min-w-60 flex-1 flex-col gap-1 text-sm font-medium">
          Search
          <input
            name="q"
            type="search"
            defaultValue={q}
            placeholder="Name, email or phone"
            className="h-10 rounded-[var(--radius-control)] border border-stroke bg-pearl px-3 text-[0.9375rem]"
          />
        </label>
        <button
          type="submit"
          className={buttonClasses("outline", "sm", "h-10")}
        >
          Show
        </button>
      </form>
      <p className="text-sm text-taupe">
        {list.total} {list.total === 1 ? "customer" : "customers"}.
      </p>
      {list.rows.length === 0 ? (
        <Empty>
          {q || segment !== "all"
            ? "No customers match."
            : "No customer accounts yet."}
        </Empty>
      ) : (
        <div className={table.wrap}>
          <table className={table.table}>
            <thead className={table.head}>
              <tr>
                <th className={table.th}>Customer</th>
                <th className={table.th}>Joined</th>
                <th className={cn(table.th, "text-right")}>Orders</th>
                <th className={cn(table.th, "text-right")}>Spent</th>
                <th className={table.th}>Last order</th>
                <th className={table.th}>
                  <span className="sr-only">Notes</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.rows.map((row) => (
                <tr key={row.id} className={table.row}>
                  <td className={table.td}>
                    <Link
                      href={`/admin/customers/${row.id}`}
                      className={table.link}
                    >
                      <span dir="auto">{row.name || row.email}</span>
                    </Link>
                    {row.name && (
                      <span className="block text-sm text-taupe">
                        {row.email}
                      </span>
                    )}
                  </td>
                  <td className={cn(table.td, "whitespace-nowrap")}>
                    {dateOnly.format(row.createdAt)}
                  </td>
                  <td className={table.num}>{row.orders}</td>
                  <td className={table.num}>
                    {money(row.spentMinor, baseCurrency)}
                  </td>
                  <td className={cn(table.td, "whitespace-nowrap")}>
                    {row.lastOrderAt ? dateOnly.format(row.lastOrderAt) : "—"}
                  </td>
                  <td className={table.td}>
                    <span className="flex flex-wrap gap-1.5">
                      {row.status === "suspended" && (
                        <Pill tone="garnet">Suspended</Pill>
                      )}
                      {row.status === "deletion_requested" && (
                        <Pill tone="topaz">Asked to be deleted</Pill>
                      )}
                      {row.status === "deleted" && <Pill>Deleted</Pill>}
                      {!row.emailVerified && <Pill>Email not confirmed</Pill>}
                      {row.newsletter && (
                        <Pill tone="sapphire">Newsletter</Pill>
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
