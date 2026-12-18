import type { Metadata } from "next";
import { LoyaltyForm } from "@/components/admin/RewardForms";
import { Facts, NoAccess, PageHeader, Panel } from "@/components/admin/ui";
import { getDb } from "@/db";
import { money } from "@/lib/admin/format";
import { moneyInput } from "@/lib/admin/parse";
import { loyaltyTotals } from "@/lib/admin/rewards";
import {
  loyaltySettings,
  pointsValueBase,
} from "@/lib/marketing/loyalty-settings";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Points and referrals" };

export default async function LoyaltyPage() {
  const member = await requireStaff();
  if (!can(member, "marketing.manage"))
    return <NoAccess what="points and referrals" />;
  const db = await getDb();
  const [settings, totals] = await Promise.all([
    loyaltySettings(db),
    loyaltyTotals(db),
  ]);
  return (
    <>
      <PageHeader
        title="Points and referrals"
        description="Off until you switch it on. Customers see their points and invite link in their account, and choose how many points to use at checkout. Change a customer's points from their page under Customers."
      />
      <Panel title="In numbers">
        <Facts
          items={[
            ["Customers with points", String(totals.members)],
            [
              "Points not yet spent",
              `${totals.outstanding.toLocaleString("en")} (worth ${money(pointsValueBase(totals.outstanding, settings), "ILS")} at today's value)`,
            ],
            ["Customers who joined through a friend", String(totals.referred)],
          ]}
        />
      </Panel>
      <Panel title="Rules">
        <LoyaltyForm
          initial={{
            enabled: settings.enabled,
            pointsPerUnit: settings.pointsPerUnit,
            value: moneyInput(settings.valuePer100Minor, "ILS"),
            minRedeem: settings.minRedeem,
            maxSharePercent: settings.maxSharePercent,
            referralsEnabled: settings.referralsEnabled,
            referrerPoints: settings.referrerPoints,
            refereePoints: settings.refereePoints,
          }}
        />
      </Panel>
    </>
  );
}
