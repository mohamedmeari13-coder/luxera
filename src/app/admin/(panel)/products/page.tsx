import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import {
  Empty,
  NoAccess,
  PageHeader,
  Pagination,
  Pill,
  productStatusTone,
  table,
} from "@/components/admin/ui";
import { buttonClasses } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { getDb } from "@/db";
import { productStatuses } from "@/db/schema/catalog";
import { money, words } from "@/lib/admin/format";
import { catalogChoices, listProducts } from "@/lib/admin/products";
import { imageSrc } from "@/lib/catalog/shared";
import { cn } from "@/lib/cn";
import { baseCurrency } from "@/lib/money/currencies";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Products" };

const control =
  "h-10 rounded-[var(--radius-control)] border border-stroke bg-pearl px-3 text-[0.9375rem]";

export default async function ProductsPage({
  searchParams,
}: PageProps<"/admin/products">) {
  const member = await requireStaff();
  if (!can(member, "products.view")) return <NoAccess what="products" />;
  const query = await searchParams;
  const one = (value: string | string[] | undefined) =>
    typeof value === "string" ? value : "";
  const q = one(query.q).slice(0, 100);
  const status = (productStatuses as readonly string[]).includes(
    one(query.status),
  )
    ? (one(query.status) as (typeof productStatuses)[number])
    : "all";
  const categoryId = /^[0-9a-f-]{36}$/i.test(one(query.category))
    ? one(query.category)
    : undefined;
  const db = await getDb();
  const [{ items, total, pages }, choices] = await Promise.all([
    listProducts(db, {
      q,
      status,
      categoryId,
      page: Number(one(query.page)) || 1,
    }),
    catalogChoices(db),
  ]);
  const page = Math.min(Math.max(1, Number(one(query.page)) || 1), pages);
  const href = (p: number) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (status !== "all") params.set("status", status);
    if (categoryId) params.set("category", categoryId);
    if (p > 1) params.set("page", String(p));
    const text = params.toString();
    return text ? `/admin/products?${text}` : "/admin/products";
  };
  const edit = can(member, "products.edit");

  return (
    <>
      <PageHeader
        title="Products"
        description={`${total} ${total === 1 ? "piece" : "pieces"}${status !== "all" ? ` ${words(status).toLowerCase()}` : ""}. Prices shown in ${baseCurrency}.`}
        actions={
          <>
            <Link
              href="/admin/products/import"
              className={buttonClasses("outline", "sm")}
            >
              Import or export
            </Link>
            {edit && (
              <Link
                href="/admin/products/new"
                className={buttonClasses("solid", "sm")}
              >
                Add a piece
              </Link>
            )}
          </>
        }
      />
      {query.deleted && <Notice tone="emerald">The piece was deleted.</Notice>}
      <form
        role="search"
        action="/admin/products"
        className="flex flex-wrap items-end gap-3"
      >
        <label className="flex min-w-60 flex-1 flex-col gap-1 text-sm font-medium">
          Search
          <input
            name="q"
            type="search"
            defaultValue={q}
            placeholder="Name, SKU or barcode"
            className={control}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Status
          <select name="status" defaultValue={status} className={control}>
            <option value="all">All</option>
            {productStatuses.map((value) => (
              <option key={value} value={value}>
                {words(value)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Category
          <select
            name="category"
            defaultValue={categoryId ?? ""}
            className={control}
          >
            <option value="">All</option>
            {choices.categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.parentId ? `– ${category.name}` : category.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          className={buttonClasses("outline", "sm", "h-10")}
        >
          Show
        </button>
      </form>

      {items.length === 0 ? (
        <Empty>
          {q || status !== "all" || categoryId
            ? "No pieces match. Try fewer words or another status."
            : "No pieces yet. Add the first one."}
        </Empty>
      ) : (
        <div className={table.wrap}>
          <table className={table.table}>
            <thead className={table.head}>
              <tr>
                <th className={table.th}>
                  <span className="sr-only">Photo</span>
                </th>
                <th className={table.th}>Piece</th>
                <th className={table.th}>Status</th>
                <th className={table.th}>Category</th>
                <th className={cn(table.th, "text-right")}>Variants</th>
                <th className={cn(table.th, "text-right")}>Free to sell</th>
                <th className={cn(table.th, "text-right")}>Price</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className={table.row}>
                  <td className="w-16 py-2 ps-4">
                    {item.imageKey ? (
                      <Image
                        src={imageSrc(item.imageKey)}
                        alt=""
                        width={48}
                        height={60}
                        className="h-15 w-12 bg-sand object-cover"
                      />
                    ) : (
                      <span className="block h-15 w-12 bg-sand/60" />
                    )}
                  </td>
                  <td className={table.td}>
                    <Link
                      href={`/admin/products/${item.id}`}
                      className={table.link}
                    >
                      {item.title}
                    </Link>
                    <span className="block text-sm text-taupe">
                      {item.sku}
                      {item.isFeatured && ", featured"}
                    </span>
                  </td>
                  <td className={table.td}>
                    <Pill tone={productStatusTone[item.status]}>
                      {words(item.status)}
                    </Pill>
                  </td>
                  <td className={table.td}>{item.category ?? "—"}</td>
                  <td className={table.num}>{item.variants}</td>
                  <td
                    className={cn(
                      table.num,
                      item.available <= 0 && "text-garnet",
                    )}
                  >
                    {item.available}
                  </td>
                  <td className={table.num}>
                    {item.priceFromMinor === null
                      ? "No price"
                      : item.priceFromMinor === item.priceToMinor
                        ? money(item.priceFromMinor, baseCurrency)
                        : `${money(item.priceFromMinor, baseCurrency)}–${money(item.priceToMinor!, baseCurrency)}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination page={page} pages={pages} href={href} />
    </>
  );
}
