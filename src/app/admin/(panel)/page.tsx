import type { Metadata } from "next";
import Link from "next/link";
import {
  Empty,
  NoAccess,
  PageHeader,
  Panel,
  table,
} from "@/components/admin/ui";
import { getDb } from "@/db";
import { money } from "@/lib/admin/format";
import { isPeriod, overview, periods } from "@/lib/admin/overview";
import { pendingDeletionCount } from "@/lib/account/deletion";
import { newContactCount } from "@/lib/content/contact";
import { pendingReviewCount } from "@/lib/reviews/core";
import { securityAlerts } from "@/lib/admin/security";
import { countryName } from "@/lib/geo/names";
import { cn } from "@/lib/cn";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Overview" };

/** One figure of the ledger. A word instead of a number ("No orders") is set small and quiet. */
function Figure({
  label,
  value,
  note,
  words = false,
}: {
  label: string;
  value: string;
  note?: string;
  words?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1 bg-ivory px-5 py-4">
      <dt className="text-sm text-taupe">{label}</dt>
      <dd
        className={
          words
            ? "pt-2 text-lg text-taupe"
            : "font-display text-3xl tabular-nums"
        }
      >
        {value}
      </dd>
      {note && <dd className="text-sm text-taupe">{note}</dd>}
    </div>
  );
}

const ledger =
  "grid gap-px border border-line bg-line sm:grid-cols-2 xl:grid-cols-4";

export default async function OverviewPage({
  searchParams,
}: PageProps<"/admin">) {
  const member = await requireStaff();
  if (!can(member, "dashboard.view")) {
    return (
      <>
        <PageHeader
          title={`Hello, ${member.displayName}`}
          description="Use the menu to get to your work."
        />
        <NoAccess what="the sales figures" />
      </>
    );
  }
  const query = await searchParams;
  const period = isPeriod(query.period) ? query.period : "30d";
  const db = await getDb();
  const [data, newMessages, waitingReviews, toDelete, alerts] =
    await Promise.all([
      overview(db, period),
      can(member, "customers.view") ? newContactCount(db) : 0,
      can(member, "reviews.moderate") ? pendingReviewCount(db) : 0,
      can(member, "customers.edit") ? pendingDeletionCount(db) : 0,
      can(member, "security.view") ? securityAlerts(db) : [],
    ]);
  const redAlerts = alerts.filter((alert) => alert.tone === "garnet").length;
  const base = data.baseCurrency;
  const net = data.grossBaseMinor - data.refundedBaseMinor;
  const counted = data.orders - data.ordersWithoutRate;
  const average = counted > 0 ? Math.round(data.grossBaseMinor / counted) : 0;
  const noRate =
    data.ordersWithoutRate > 0
      ? `${data.ordersWithoutRate} paid ${data.ordersWithoutRate === 1 ? "order has" : "orders have"} no exchange rate and ${data.ordersWithoutRate === 1 ? "is" : "are"} left out; see the currencies table.`
      : undefined;
  const attention = [
    redAlerts > 0 && {
      href: "/admin/security",
      text: `${redAlerts} security ${redAlerts === 1 ? "alert" : "alerts"} to read`,
    },
    data.waiting.toShip > 0 && {
      href: "/admin/orders?view=to_ship",
      text: `${data.waiting.toShip} paid ${data.waiting.toShip === 1 ? "order" : "orders"} to send`,
    },
    data.waiting.manualRefunds > 0 && {
      href: "/admin/orders?view=refunds",
      text: `${data.waiting.manualRefunds} ${data.waiting.manualRefunds === 1 ? "refund" : "refunds"} to make in a provider's back office`,
    },
    newMessages > 0 && {
      href: "/admin/inbox",
      text: `${newMessages} new contact ${newMessages === 1 ? "message" : "messages"}`,
    },
    toDelete > 0 && {
      href: "/admin/customers?segment=deletion",
      text: `${toDelete} ${toDelete === 1 ? "customer asked" : "customers asked"} to be deleted`,
    },
    waitingReviews > 0 && {
      href: "/admin/reviews",
      text: `${waitingReviews} ${waitingReviews === 1 ? "review" : "reviews"} to read`,
    },
    data.lowStockCount > 0 && {
      href: "/admin/inventory?view=low",
      text: `${data.lowStockCount} ${data.lowStockCount === 1 ? "piece" : "pieces"} running low`,
    },
  ].filter((item): item is { href: string; text: string } => Boolean(item));

  return (
    <>
      <PageHeader
        title="Overview"
        description={`Paid orders and refunds since ${data.since.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jerusalem" })}. Totals across currencies are in ${base}, at the rate fixed when each order was placed.`}
        actions={
          <nav aria-label="Period" className="flex flex-wrap gap-1">
            {Object.entries(periods).map(([key, value]) => (
              <Link
                key={key}
                href={`/admin?period=${key}`}
                aria-current={key === period ? "page" : undefined}
                className={cn(
                  "rounded-full px-3 py-1 text-sm",
                  key === period
                    ? "bg-onyx text-pearl"
                    : "text-taupe hover:bg-sand/60 hover:text-onyx",
                )}
              >
                {value.label}
              </Link>
            ))}
          </nav>
        }
      />

      {attention.length > 0 && (
        <ul className="flex flex-wrap gap-x-6 gap-y-2 border-s-2 border-topaz bg-topaz-wash px-4 py-3 text-[0.9375rem]">
          {attention.map((item) => (
            <li key={item.href}>
              <Link href={item.href} className={table.link}>
                {item.text}
              </Link>
            </li>
          ))}
        </ul>
      )}

      <dl className={ledger}>
        <Figure
          label="Sales"
          value={money(data.grossBaseMinor, base)}
          note={noRate}
        />
        <Figure label="Refunds" value={money(data.refundedBaseMinor, base)} />
        <Figure label="Revenue after refunds" value={money(net, base)} />
        <Figure
          label="Average order"
          value={counted > 0 ? money(average, base) : "No orders yet"}
          words={counted === 0}
        />
      </dl>
      <dl className={cn(ledger, "-mt-4")}>
        <Figure label="Paid orders" value={String(data.orders)} />
        <Figure
          label="Customers who bought"
          value={String(data.buyers)}
          note="Counted by email address."
        />
        <Figure
          label="New customer accounts"
          value={String(data.newAccounts)}
        />
        <Figure
          label="Conversion rate"
          value="In Google Analytics"
          words
          note="Visits are counted there, only for visitors who agree to it, so the rate is read in Google Analytics (Reports, then Monetization)."
        />
      </dl>

      <div className="grid gap-6 xl:grid-cols-2">
        <Panel title="Sales by currency">
          {data.byCurrency.length === 0 ? (
            <Empty>No paid orders in this period.</Empty>
          ) : (
            <div className={table.wrap}>
              <table className={table.table}>
                <thead className={table.head}>
                  <tr>
                    <th className={table.th}>Currency</th>
                    <th className={cn(table.th, "text-right")}>Orders</th>
                    <th className={cn(table.th, "text-right")}>Sales</th>
                    <th className={cn(table.th, "text-right")}>Refunded</th>
                    <th className={cn(table.th, "text-right")}>Average</th>
                  </tr>
                </thead>
                <tbody>
                  {data.byCurrency.map((row) => (
                    <tr key={row.currency} className={table.row}>
                      <td className={table.td}>{row.currency}</td>
                      <td className={table.num}>{row.orders}</td>
                      <td className={table.num}>
                        {money(row.grossMinor, row.currency)}
                      </td>
                      <td className={table.num}>
                        {money(row.refundedMinor, row.currency)}
                      </td>
                      <td className={table.num}>
                        {row.orders > 0
                          ? money(
                              Math.round(row.grossMinor / row.orders),
                              row.currency,
                            )
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel title="Best sellers">
          {data.bestSellers.length === 0 ? (
            <Empty>No pieces sold in this period.</Empty>
          ) : (
            <div className={table.wrap}>
              <table className={table.table}>
                <thead className={table.head}>
                  <tr>
                    <th className={table.th}>Piece</th>
                    <th className={cn(table.th, "text-right")}>Sold</th>
                    <th className={cn(table.th, "text-right")}>Orders</th>
                  </tr>
                </thead>
                <tbody>
                  {data.bestSellers.map((row) => (
                    <tr key={row.productId ?? row.title} className={table.row}>
                      <td className={table.td}>
                        {row.productId ? (
                          <Link
                            href={`/admin/products/${row.productId}`}
                            className={table.link}
                          >
                            {row.title}
                          </Link>
                        ) : (
                          row.title
                        )}
                      </td>
                      <td className={table.num}>{row.units}</td>
                      <td className={table.num}>{row.orders}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel title="Sales by country" description={`In ${base}.`}>
          {data.byCountry.length === 0 ? (
            <Empty>No paid orders in this period.</Empty>
          ) : (
            <div className={table.wrap}>
              <table className={table.table}>
                <thead className={table.head}>
                  <tr>
                    <th className={table.th}>Delivered to</th>
                    <th className={cn(table.th, "text-right")}>Orders</th>
                    <th className={cn(table.th, "text-right")}>Sales</th>
                  </tr>
                </thead>
                <tbody>
                  {data.byCountry.map((row) => (
                    <tr key={row.country} className={table.row}>
                      <td className={table.td}>
                        {row.country.length === 2
                          ? countryName(row.country, "en")
                          : "No delivery address"}
                      </td>
                      <td className={table.num}>{row.orders}</td>
                      <td className={table.num}>
                        {money(row.baseMinor, base)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel
          title="Sales by category"
          description={`Each piece counts under its main category. In ${base}.`}
        >
          {data.byCategory.length === 0 ? (
            <Empty>No pieces sold in this period.</Empty>
          ) : (
            <div className={table.wrap}>
              <table className={table.table}>
                <thead className={table.head}>
                  <tr>
                    <th className={table.th}>Category</th>
                    <th className={cn(table.th, "text-right")}>Pieces</th>
                    <th className={cn(table.th, "text-right")}>Sales</th>
                  </tr>
                </thead>
                <tbody>
                  {data.byCategory.map((row) => (
                    <tr key={row.category} className={table.row}>
                      <td className={table.td}>{row.category}</td>
                      <td className={table.num}>{row.units}</td>
                      <td className={table.num}>
                        {money(row.baseMinor, base)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel
          title="Running low"
          description="Pieces free to sell at or below their product's low-stock level."
          actions={
            <Link href="/admin/inventory?view=low" className={table.link}>
              All low stock
            </Link>
          }
          className="xl:col-span-2"
        >
          {data.lowStock.length === 0 ? (
            <Empty>Nothing is running low.</Empty>
          ) : (
            <div className={table.wrap}>
              <table className={table.table}>
                <thead className={table.head}>
                  <tr>
                    <th className={table.th}>Piece</th>
                    <th className={table.th}>SKU</th>
                    <th className={cn(table.th, "text-right")}>Free to sell</th>
                    <th className={cn(table.th, "text-right")}>Alert at</th>
                  </tr>
                </thead>
                <tbody>
                  {data.lowStock.map((row) => (
                    <tr key={row.sku} className={table.row}>
                      <td className={table.td}>
                        <Link
                          href={`/admin/products/${row.productId}`}
                          className={table.link}
                        >
                          {row.title}
                        </Link>
                      </td>
                      <td className={table.td}>{row.sku}</td>
                      <td
                        className={cn(
                          table.num,
                          row.available <= 0 && "text-garnet",
                        )}
                      >
                        {row.available}
                      </td>
                      <td className={table.num}>{row.threshold}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}
