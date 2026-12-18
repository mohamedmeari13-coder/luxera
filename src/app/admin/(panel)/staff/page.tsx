import type { Metadata } from "next";
import Link from "next/link";
import { InviteStaffForm } from "@/components/admin/StaffForms";
import {
  NoAccess,
  PageHeader,
  Panel,
  Pill,
  dateTime,
  table,
} from "@/components/admin/ui";
import { getDb } from "@/db";
import { can, listRoles, listStaff } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Staff" };

export default async function StaffPage() {
  const member = await requireStaff();
  if (!can(member, "staff.manage")) return <NoAccess what="managing staff" />;
  const db = await getDb();
  const [people, roles] = await Promise.all([listStaff(db), listRoles(db)]);
  return (
    <>
      <PageHeader
        title="Staff"
        description="Everyone who can open this panel. Each person signs in with their own password and an authenticator app on their phone."
      />
      <div className={table.wrap}>
        <table className={table.table}>
          <thead className={table.head}>
            <tr>
              <th className={table.th}>Person</th>
              <th className={table.th}>Roles</th>
              <th className={table.th}>Last sign-in</th>
              <th className={table.th}>Status</th>
            </tr>
          </thead>
          <tbody>
            {people.map((person) => (
              <tr key={person.id} className={table.row}>
                <td className={table.td}>
                  <Link
                    href={`/admin/staff/${person.id}`}
                    className={table.link}
                  >
                    {person.displayName}
                  </Link>
                  {person.id === member.id && (
                    <span className="text-sm text-taupe"> (you)</span>
                  )}
                  <span className="block text-sm text-taupe">
                    {person.email}
                  </span>
                </td>
                <td className={table.td}>
                  {person.roles.map((role) => role.name).join(", ") || "—"}
                </td>
                <td className={table.td}>
                  {person.lastLoginAt
                    ? dateTime.format(person.lastLoginAt)
                    : "Never"}
                </td>
                <td className={table.td}>
                  <span className="flex flex-wrap gap-1.5">
                    {person.isActive ? (
                      <Pill tone="emerald">Active</Pill>
                    ) : (
                      <Pill>Switched off</Pill>
                    )}
                    {!person.authenticator && (
                      <Pill tone="topaz">Not set up yet</Pill>
                    )}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Panel
        title="Invite someone"
        description="You get a link to send them yourself (the panel does not email it). With it they choose a password and set up their authenticator app."
      >
        <InviteStaffForm
          roles={roles.map(({ id, name, description }) => ({
            id,
            name,
            description,
          }))}
        />
      </Panel>
    </>
  );
}
