import type { Metadata } from "next";
import Link from "next/link";
import { StockForm } from "@/components/admin/StockForm";
import {
  Empty,
  NoAccess,
  PageHeader,
  Pagination,
  Pill,
  table,
} from "@/components/admin/ui";
import { buttonClasses } from "@/components/ui/Button";
import { getDb } from "@/db";
import { stockList } from "@/lib/admin/inventory";
import { cn } from "@/lib/cn";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Inventory" };

const views = {
  all: "Everything",
  low: "Running low",
  out: "Sold out",
} as const;

export default async function InventoryPage({
  searchParams,
}: PageProps<"/admin/inventory">) {
  const member = await requireStaff();
  if (!can(member, "products.view")) return <NoAccess what="stock" />;
  const query = await searchParams;
  const one = (value: string | string[] | undefined) =>
    typeof value === "string" ? value : "";
  const q = one(query.q).slice(0, 100);
  const view = (
    one(query.view) in views ? one(query.view) : "all"
  ) as keyof typeof views;
  const pageWanted = Number(one(query.page)) || 1;
  const { rows, total, pages } = await stockList(await getDb(), {
    q,
    view,
    page: pageWanted,
  });
  const page = Math.min(Math.max(1, pageWanted), pages);
  const href = (p: number, v: string = view) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (v !== "all") params.set("view", v);
    if (p > 1) params.set("page", String(p));
    const text = params.toString();
    return text ? `/admin/inventory?${text}` : "/admin/inventory";
  };
  const adjust = can(member, "inventory.adjust");
  return (
    <>
      <PageHeader
        title="Inventory"
        description="Pieces on hand per variant. Held pieces wait for unpaid orders and come back if the order is not paid. Every change is kept with its reason."
      />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <nav aria-label="Show" className="flex flex-wrap gap-1">
          {Object.entries(views).map(([key, label]) => (
            <Link
              key={key}
              href={href(1, key)}
              aria-current={key === view ? "page" : undefined}
              className={cn(
                "rounded-full px-3 py-1 text-sm",
                key === view
                  ? "bg-onyx text-pearl"
                  : "text-taupe hover:bg-sand/60 hover:text-onyx",
              )}
            >
              {label}
            </Link>
          ))}
        </nav>
        <form
          role="search"
          action="/admin/inventory"
          className="flex items-end gap-2"
        >
          {view !== "all" && <input type="hidden" name="view" value={view} />}
          <label className="flex flex-col gap-1 text-sm font-medium">
            Search
            <input
              name="q"
              type="search"
              defaultValue={q}
              placeholder="Name, SKU or barcode"
              className="h-10 w-64 rounded-[var(--radius-control)] border border-stroke bg-pearl px-3 text-[0.9375rem]"
            />
          </label>
          <button
            type="submit"
            className={buttonClasses("outline", "sm", "h-10")}
          >
            Show
          </button>
        </form>
      </div>
      <p className="text-sm text-taupe">
        {total} {total === 1 ? "variant" : "variants"}.
      </p>
      {rows.length === 0 ? (
        <Empty>
          {view === "all" ? "No variants match." : "Nothing here: good news."}
        </Empty>
      ) : (
        <ul className="flex flex-col border border-line bg-ivory">
          {rows.map((row) => {
            const free = row.onHand - row.reserved;
            return (
              <li
                key={row.variantId}
                className="flex flex-col gap-3 border-b border-line px-4 py-4 last:border-b-0"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-col">
                    <Link
                      href={`/admin/products/${row.productId}#variants`}
                      className={table.link}
                    >
                      {row.title}
                    </Link>
                    <span className="text-sm text-taupe">
                      {row.sku}
                      {row.options && `, ${row.options}`}
                    </span>
                    <span className="mt-1 flex gap-1.5">
                      {row.productStatus !== "active" && (
                        <Pill tone="neutral">
                          {row.productStatus === "draft" ? "Draft" : "Archived"}
                        </Pill>
                      )}
                      {!row.isActive && <Pill tone="topaz">Variant off</Pill>}
                    </span>
                  </div>
                  <dl className="flex gap-6 text-right text-sm">
                    <div>
                      <dt className="text-taupe">On hand</dt>
                      <dd className="text-lg tabular-nums">{row.onHand}</dd>
                    </div>
                    <div>
                      <dt className="text-taupe">Held</dt>
                      <dd className="text-lg tabular-nums">{row.reserved}</dd>
                    </div>
                    <div>
                      <dt className="text-taupe">Free to sell</dt>
                      <dd
                        className={cn(
                          "text-lg tabular-nums",
                          free <= 0
                            ? "text-garnet"
                            : free <= row.threshold && "text-topaz",
                        )}
                      >
                        {free}
                      </dd>
                    </div>
                    <div className="self-end">
                      <Link
                        href={`/admin/inventory/${row.variantId}`}
                        className={table.link}
                      >
                        History
                      </Link>
                    </div>
                  </dl>
                </div>
                {adjust && (
                  <StockForm variantId={row.variantId} label={row.sku} />
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Pagination page={page} pages={pages} href={(p) => href(p)} />
    </>
  );
}
