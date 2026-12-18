import type { Metadata } from "next";
import Form from "next/form";
import { Button } from "@/components/ui/Button";
import {
  NoAccess,
  PageHeader,
  Panel,
  countryName,
  table,
} from "@/components/admin/ui";
import { getDb } from "@/db";
import { money } from "@/lib/admin/format";
import { reportMonths, schemeNames, taxReport } from "@/lib/admin/tax";
import { cn } from "@/lib/cn";
import { paymentMode } from "@/lib/payments/registry";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";
import type { TaxScheme } from "@/lib/tax/engine";

export const metadata: Metadata = { title: "Tax report" };

const schemeWords = (key: string) =>
  key === "none"
    ? "No tax charged"
    : key
        .split("+")
        .map((part) => schemeNames[part as TaxScheme] ?? part)
        .join(" and ");

export default async function TaxReportPage({
  searchParams,
}: PageProps<"/admin/settings/tax/report">) {
  const member = await requireStaff();
  if (!can(member, "settings.tax")) return <NoAccess what="tax settings" />;
  const query = await searchParams;
  const one = (value: string | string[] | undefined) =>
    Array.isArray(value) ? value[0] : value;
  const range = reportMonths(one(query.from), one(query.to));
  const mode = paymentMode();
  const rows = await taxReport(await getDb(), range.from, range.to, mode);
  const csvHref = `/admin/tax-report?from=${range.fromMonth}&to=${range.toMonth}`;
  return (
    <>
      <PageHeader
        title="Tax report"
        description={`Paid orders by month, delivery country and tax, in each order's currency (${mode} payments only). Amounts are what customers paid; refunds are listed beside them. For your accountant: the store does not file returns.`}
        back={{ href: "/admin/settings/tax", label: "Tax" }}
      />
      <Form
        action="/admin/settings/tax/report"
        className="flex flex-wrap items-end gap-3"
      >
        <label className="flex flex-col gap-1 text-sm font-medium">
          From month
          <input
            type="month"
            name="from"
            defaultValue={range.fromMonth}
            className="h-10 rounded-[var(--radius-control)] border border-stroke bg-pearl px-3 text-[0.9375rem] font-normal"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          To month
          <input
            type="month"
            name="to"
            defaultValue={range.toMonth}
            className="h-10 rounded-[var(--radius-control)] border border-stroke bg-pearl px-3 text-[0.9375rem] font-normal"
          />
        </label>
        <Button type="submit" size="sm" variant="outline">
          Show
        </Button>
        {rows.length > 0 && (
          <a href={csvHref} className={cn(table.link, "pb-2 text-sm")}>
            Download as CSV
          </a>
        )}
      </Form>
      <Panel>
        {rows.length === 0 ? (
          <p className="text-[0.9375rem] text-taupe">
            No paid orders in these months.
          </p>
        ) : (
          <div className={table.wrap}>
            <table className={table.table}>
              <thead className={table.head}>
                <tr>
                  <th className={table.th}>Month</th>
                  <th className={table.th}>Delivered to</th>
                  <th className={table.th}>Tax</th>
                  <th className={cn(table.th, "text-right")}>Orders</th>
                  <th className={cn(table.th, "text-right")}>Paid</th>
                  <th className={cn(table.th, "text-right")}>Tax in it</th>
                  <th className={cn(table.th, "text-right")}>Refunded</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr
                    key={`${row.month}-${row.country}-${row.scheme}-${row.currency}`}
                    className={table.row}
                  >
                    <td className={table.td}>{row.month}</td>
                    <td className={table.td}>{countryName(row.country)}</td>
                    <td className={table.td}>{schemeWords(row.scheme)}</td>
                    <td className={table.num}>{row.orders}</td>
                    <td className={table.num}>
                      {money(row.salesMinor, row.currency)}
                    </td>
                    <td className={table.num}>
                      {money(row.taxMinor, row.currency)}
                    </td>
                    <td className={table.num}>
                      {row.refundedMinor
                        ? money(row.refundedMinor, row.currency)
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}
