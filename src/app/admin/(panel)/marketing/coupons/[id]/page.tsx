import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { switchCouponAction } from "@/app/admin/actions/rewards";
import { AdminForm } from "@/components/admin/forms";
import { CouponForm } from "@/components/admin/RewardForms";
import {
  Empty,
  Facts,
  NoAccess,
  PageHeader,
  Panel,
  Pill,
  dateTime,
  orderStatusTone,
  table,
} from "@/components/admin/ui";
import { getDb } from "@/db";
import { money, words } from "@/lib/admin/format";
import { israelInput, moneyInput } from "@/lib/admin/parse";
import { couponDetail, couponState, rewardScopes } from "@/lib/admin/rewards";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";
import { couponGives, couponStates } from "../describe";

export const metadata: Metadata = { title: "Discount code" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function CouponPage({
  params,
}: PageProps<"/admin/marketing/coupons/[id]">) {
  const member = await requireStaff();
  if (!can(member, "marketing.manage"))
    return <NoAccess what="discount codes" />;
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const db = await getDb();
  const [detail, scopes] = await Promise.all([
    couponDetail(db, id),
    rewardScopes(db),
  ]);
  if (!detail) notFound();
  const { coupon, uses } = detail;
  const [label, tone] = couponStates[couponState(coupon)];
  const currency = coupon.currencyCode ?? "ILS";
  const paid = uses.filter((use) => use.paidAt !== null);
  return (
    <>
      <PageHeader
        title={coupon.code}
        back={{ href: "/admin/marketing/coupons", label: "All codes" }}
        description={couponGives(coupon)}
        actions={
          <AdminForm
            action={switchCouponAction.bind(null, coupon.id, !coupon.isActive)}
            submit={coupon.isActive ? "Switch off now" : "Switch on"}
            variant="outline"
            inline
          />
        }
      />
      <Panel title="Where it stands">
        <Facts
          items={[
            [
              "Status",
              <Pill key="s" tone={tone}>
                {label}
              </Pill>,
            ],
            [
              "Used",
              `${coupon.redeemedCount}${coupon.maxRedemptions !== null ? ` of ${coupon.maxRedemptions}` : ""} (held by unpaid orders included)`,
            ],
            ["Paid orders", String(paid.length)],
            ["Created", dateTime.format(coupon.createdAt)],
          ]}
        />
      </Panel>
      <Panel title="Settings">
        <CouponForm
          id={coupon.id}
          scopes={{
            ...scopes,
            markets: scopes.markets.map((m) => ({
              code: m.code,
              name: m.name.en ?? m.code,
            })),
          }}
          initial={{
            code: coupon.code,
            description: coupon.description,
            kind: coupon.kind,
            percent: coupon.percentBps ? String(coupon.percentBps / 100) : "",
            amount: moneyInput(coupon.amountMinor, currency),
            currency,
            minimum: moneyInput(coupon.minSubtotalMinor, currency),
            maxRedemptions:
              coupon.maxRedemptions === null
                ? ""
                : String(coupon.maxRedemptions),
            maxPerCustomer: String(coupon.maxPerCustomer),
            categoryIds: coupon.appliesTo?.categoryIds ?? [],
            productIds: coupon.appliesTo?.productIds ?? [],
            excludeSaleItems: Boolean(coupon.appliesTo?.excludeSaleItems),
            marketCodes: coupon.marketCodes ?? [],
            startsAt: israelInput(coupon.startsAt),
            endsAt: israelInput(coupon.endsAt),
            isActive: coupon.isActive,
            used: coupon.redeemedCount,
          }}
        />
      </Panel>
      <Panel title="Orders with this code">
        {uses.length === 0 ? (
          <Empty>No order has used it yet.</Empty>
        ) : (
          <div className={table.wrap}>
            <table className={table.table}>
              <thead className={table.head}>
                <tr>
                  <th className={table.th}>Order</th>
                  <th className={table.th}>Customer</th>
                  <th className={table.th}>Status</th>
                  <th className={`${table.th} text-right`}>Took off</th>
                  <th className={`${table.th} text-right`}>Paid</th>
                  <th className={table.th}>Placed</th>
                </tr>
              </thead>
              <tbody>
                {uses.map((use) => (
                  <tr key={use.number} className={table.row}>
                    <td className={table.td}>
                      <Link
                        href={`/admin/orders/${use.number}`}
                        className={table.link}
                        dir="ltr"
                      >
                        {use.number}
                      </Link>
                    </td>
                    <td className={`${table.td} whitespace-nowrap`} dir="ltr">
                      {use.email}
                    </td>
                    <td className={table.td}>
                      <Pill tone={orderStatusTone[use.status] ?? "neutral"}>
                        {words(use.status)}
                      </Pill>
                    </td>
                    <td className={table.num}>
                      {money(
                        use.discountMinor -
                          use.pointsValueMinor +
                          use.shippingDiscountMinor,
                        use.currencyCode,
                      )}
                    </td>
                    <td className={table.num}>
                      {money(use.totalMinor, use.currencyCode)}
                    </td>
                    <td className={`${table.td} whitespace-nowrap`}>
                      {dateTime.format(use.createdAt)}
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
