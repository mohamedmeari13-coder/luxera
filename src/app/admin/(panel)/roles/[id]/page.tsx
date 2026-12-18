import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { deleteRoleAction } from "@/app/admin/actions/staff";
import { RoleForm } from "@/components/admin/RoleForm";
import { AdminForm } from "@/components/admin/forms";
import { NoAccess, PageHeader, Panel } from "@/components/admin/ui";
import { Notice } from "@/components/ui/Notice";
import { getDb } from "@/db";
import { can, listRoles } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Role" };

export default async function RolePage({
  params,
  searchParams,
}: PageProps<"/admin/roles/[id]">) {
  const member = await requireStaff();
  if (!can(member, "staff.manage")) return <NoAccess what="managing staff" />;
  const { id } = await params;
  const role = (await listRoles(await getDb())).find((row) => row.id === id);
  if (!role) notFound();
  const query = await searchParams;
  return (
    <>
      <PageHeader
        title={role.name}
        back={{ href: "/admin/roles", label: "All roles" }}
        description={`${role.people} ${role.people === 1 ? "person has" : "people have"} this role.`}
      />
      {query.created && (
        <Notice tone="emerald">
          Role created. Give it to people on the Staff page.
        </Notice>
      )}
      <RoleForm role={role} />
      {!role.isSystem && role.people === 0 && (
        <Panel title="Delete this role" description="Nobody holds it.">
          <AdminForm
            action={deleteRoleAction.bind(null, role.id)}
            submit="Delete role"
            variant="outline"
            confirm="Delete this role for good?"
          />
        </Panel>
      )}
    </>
  );
}
