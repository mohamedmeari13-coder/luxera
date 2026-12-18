import type { Metadata } from "next";
import { TaxRuleForm } from "@/components/admin/TaxRuleForm";
import { NoAccess, PageHeader, Panel } from "@/components/admin/ui";
import { getDb } from "@/db";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";
import { rulePlaces } from "../../places";

export const metadata: Metadata = { title: "New tax rule" };

export default async function NewTaxRulePage() {
  const member = await requireStaff();
  if (!can(member, "settings.tax")) return <NoAccess what="tax settings" />;
  const places = await rulePlaces(await getDb());
  return (
    <>
      <PageHeader
        title="New tax rule"
        description="The rule is saved switched off. After the rate is checked with your accountant, record the check on the rule's page and switch it on."
        back={{ href: "/admin/settings/tax", label: "Tax" }}
      />
      <Panel>
        <TaxRuleForm rule={null} places={places} used={false} />
      </Panel>
    </>
  );
}
