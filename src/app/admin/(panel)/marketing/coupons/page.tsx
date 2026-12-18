import type { Metadata } from "next";
import Link from "next/link";
import {
  Empty,
  NoAccess,
  PageHeader,
  Pagination,
  Pill,
  dateTime,
  table,
} from "@/components/admin/ui";
import { buttonClasses } from "@/components/ui/Button";
import { getDb } from "@/db";
import { COUPON_PAGE, couponState, listCoupons } from "@/lib/admin/rewards";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";
import { couponGives, couponStates } from "./describe";

export const metadata: Metadata = { title: "Discount codes" };

export default async function CouponsPage({
  searchParams,
}: PageProps<"/admin/marketing/coupons">) {
  const member = await requireStaff();
  if (!can(member, "marketing.manage"))
    return <NoAccess what="discount codes" />;
  const query = await searchParams;
  const q = typeof query.q === "string" ? query.q.trim().slice(0, 40) : "";
  const page = Number(typeof query.page === "string" ? query.page : 1) || 1;
  const list = await listCoupons(await getDb(), { q, page });
  const pages = Math.max(1, Math.ceil(list.total / COUPON_PAGE));
  const href = (n: number) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (n > 1) params.set("page", String(n));
    const text = params.toString();
    return text
      ? `/admin/marketing/coupons?${text}`
      : "/admin/marketing/coupons";
  };
  return (
    <>
      <PageHeader
        title="Discount codes"
        description="Codes customers type at checkout. A use is held while an order waits for payment and given back if it is never paid. Tax is worked out on the price after the discount."
        actions={
          <Link
            href="/admin/marketing/coupons/new"
            className={buttonClasses("solid", "sm")}
          >
            New code
          </Link>
        }
      />
      <form
        role="search"
        action="/admin/marketing/coupons"
        className="flex flex-wrap items-end gap-3"
      >
        <label className="flex min-w-60 flex-1 flex-col gap-1 text-sm font-medium">
          Search
          <input
            name="q"
            type="search"
            dir="ltr"
            defaultValue={q}
            placeholder="Code"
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
      {list.rows.length === 0 ? (
        <Empty>
          {q
            ? "No code matches."
            : "No codes yet. Create one, then share it with your customers."}
        </Empty>
      ) : (
        <div className={table.wrap}>
          <table className={table.table}>
            <thead className={table.head}>
              <tr>
                <th className={table.th}>Code</th>
                <th className={table.th}>Gives</th>
                <th className={table.th}>Status</th>
                <th className={`${table.th} text-right`}>Used</th>
                <th className={table.th}>Ends</th>
              </tr>
            </thead>
            <tbody>
              {list.rows.map((coupon) => {
                const [label, tone] = couponStates[couponState(coupon)];
                return (
                  <tr key={coupon.id} className={table.row}>
                    <td className={table.td}>
                      <Link
                        href={`/admin/marketing/coupons/${coupon.id}`}
                        className={table.link}
                        dir="ltr"
                      >
                        {coupon.code}
                      </Link>
                      {coupon.description && (
                        <p className="text-sm text-taupe">
                          {coupon.description}
                        </p>
                      )}
                    </td>
                    <td className={table.td}>{couponGives(coupon)}</td>
                    <td className={table.td}>
                      <Pill tone={tone}>{label}</Pill>
                    </td>
                    <td className={table.num}>
                      {coupon.redeemedCount}
                      {coupon.maxRedemptions !== null &&
                        ` of ${coupon.maxRedemptions}`}
                    </td>
                    <td className={`${table.td} whitespace-nowrap`}>
                      {coupon.endsAt
                        ? dateTime.format(coupon.endsAt)
                        : "No end"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Pagination page={list.page} pages={pages} href={href} />
    </>
  );
}
