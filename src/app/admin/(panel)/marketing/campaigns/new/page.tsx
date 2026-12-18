import type { Metadata } from "next";
import { CampaignForm } from "@/components/admin/MessageForms";
import { NoAccess, PageHeader, Panel } from "@/components/admin/ui";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "New campaign" };

export default async function NewCampaignPage() {
  const member = await requireStaff();
  if (!can(member, "marketing.manage")) return <NoAccess what="campaigns" />;
  return (
    <>
      <PageHeader
        title="New campaign"
        back={{ href: "/admin/marketing/campaigns", label: "All campaigns" }}
        description="Write it in each language your customers use. A language left empty gets the English version, or the one you wrote. Nothing is sent until you press Send on the next page."
      />
      <Panel>
        <CampaignForm id={null} />
      </Panel>
    </>
  );
}
