import type { Metadata } from "next";
import { RoleForm } from "@/components/admin/RoleForm";
import { NoAccess, PageHeader } from "@/components/admin/ui";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Add a role" };

export default async function NewRolePage() {
  const member = await requireStaff();
  if (!can(member, "staff.manage")) return <NoAccess what="managing staff" />;
  return (
    <>
      <PageHeader
        title="Add a role"
        back={{ href: "/admin/roles", label: "All roles" }}
      />
      <RoleForm role={null} />
    </>
  );
}
