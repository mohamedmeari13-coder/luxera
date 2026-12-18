import type { Metadata } from "next";
import { CouponForm } from "@/components/admin/RewardForms";
import { NoAccess, PageHeader, Panel } from "@/components/admin/ui";
import { getDb } from "@/db";
import { rewardScopes } from "@/lib/admin/rewards";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "New discount code" };

export default async function NewCouponPage() {
  const member = await requireStaff();
  if (!can(member, "marketing.manage"))
    return <NoAccess what="discount codes" />;
  const scopes = await rewardScopes(await getDb());
  return (
    <>
      <PageHeader
        title="New discount code"
        back={{ href: "/admin/marketing/coupons", label: "All codes" }}
        description="One code per order. It takes off the pieces before delivery; a free-delivery code takes off the delivery instead."
      />
      <Panel>
        <CouponForm
          id={null}
          scopes={{
            ...scopes,
            markets: scopes.markets.map((m) => ({
              code: m.code,
              name: m.name.en ?? m.code,
            })),
          }}
          initial={{
            code: "",
            description: "",
            kind: "percent",
            percent: "",
            amount: "",
            currency: "ILS",
            minimum: "",
            maxRedemptions: "",
            maxPerCustomer: "1",
            categoryIds: [],
            productIds: [],
            excludeSaleItems: false,
            marketCodes: [],
            startsAt: "",
            endsAt: "",
            isActive: true,
            used: 0,
          }}
        />
      </Panel>
    </>
  );
}
