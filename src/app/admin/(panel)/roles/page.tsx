import type { Metadata } from "next";
import Link from "next/link";
import { NoAccess, PageHeader, Pill, table } from "@/components/admin/ui";
import { buttonClasses } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { getDb } from "@/db";
import { permissionList } from "@/lib/auth/permissions";
import { cn } from "@/lib/cn";
import { can, listRoles } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Roles" };

export default async function RolesPage({
  searchParams,
}: PageProps<"/admin/roles">) {
  const member = await requireStaff();
  if (!can(member, "staff.manage")) return <NoAccess what="managing staff" />;
  const roles = await listRoles(await getDb());
  const query = await searchParams;
  return (
    <>
      <PageHeader
        title="Roles"
        description="Bundles of permissions given to staff. A person can hold several roles; they get everything any of them allows."
        actions={
          <Link
            href="/admin/roles/new"
            className={buttonClasses("solid", "sm")}
          >
            Add a role
          </Link>
        }
      />
      {query.deleted && <Notice tone="emerald">The role was deleted.</Notice>}
      <div className={table.wrap}>
        <table className={table.table}>
          <thead className={table.head}>
            <tr>
              <th className={table.th}>Role</th>
              <th className={cn(table.th, "text-right")}>Permissions</th>
              <th className={cn(table.th, "text-right")}>People</th>
            </tr>
          </thead>
          <tbody>
            {roles.map((role) => (
              <tr key={role.id} className={table.row}>
                <td className={table.td}>
                  <span className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/admin/roles/${role.id}`}
                      className={table.link}
                    >
                      {role.name}
                    </Link>
                    {role.isSystem && <Pill>Built in</Pill>}
                  </span>
                  <span className="block text-sm text-taupe">
                    {role.description}
                  </span>
                </td>
                <td className={table.num}>
                  {role.permissions.length} of {permissionList.length}
                </td>
                <td className={table.num}>{role.people}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
