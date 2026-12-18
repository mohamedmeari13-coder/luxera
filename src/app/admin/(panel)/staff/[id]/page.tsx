import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  resetAppAction,
  staffActiveAction,
  staffRolesAction,
} from "@/app/admin/actions/staff";
import { ReissueInviteForm } from "@/components/admin/StaffForms";
import { AdminForm, Check } from "@/components/admin/forms";
import {
  Empty,
  Facts,
  NoAccess,
  PageHeader,
  Panel,
  Pill,
  dateTime,
  table,
} from "@/components/admin/ui";
import { getDb } from "@/db";
import * as s from "@/db/schema";
import { browserSummary, failureWords } from "@/lib/admin/security";
import { cn } from "@/lib/cn";
import { can, listRoles, listStaff } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";
import { desc, eq } from "drizzle-orm";

export const metadata: Metadata = { title: "Staff member" };

export default async function StaffMemberPage({
  params,
}: PageProps<"/admin/staff/[id]">) {
  const member = await requireStaff();
  if (!can(member, "staff.manage")) return <NoAccess what="managing staff" />;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = await getDb();
  const [people, roles, history] = await Promise.all([
    listStaff(db),
    listRoles(db),
    db
      .select()
      .from(s.adminLoginHistory)
      .where(eq(s.adminLoginHistory.userId, id))
      .orderBy(desc(s.adminLoginHistory.createdAt))
      .limit(20),
  ]);
  const person = people.find((p) => p.id === id);
  if (!person) notFound();
  const self = person.id === member.id;
  return (
    <>
      <PageHeader
        title={person.displayName}
        back={{ href: "/admin/staff", label: "All staff" }}
        description={
          <span className="flex flex-wrap items-center gap-1.5">
            {person.isActive ? (
              <Pill tone="emerald">Active</Pill>
            ) : (
              <Pill>Switched off</Pill>
            )}
            {person.authenticator ? (
              <Pill tone="sapphire">Authenticator set up</Pill>
            ) : (
              <Pill tone="topaz">Not set up yet</Pill>
            )}
            {self && <Pill>You</Pill>}
          </span>
        }
      />
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <Panel
          title="Roles"
          description="What the person can see and do. Changes apply from their next page."
        >
          <AdminForm
            action={staffRolesAction.bind(null, person.id)}
            submit="Save roles"
          >
            <fieldset className="flex flex-col gap-2">
              <legend className="sr-only">Roles</legend>
              {roles.map((role) => (
                <Check
                  key={role.id}
                  name="role"
                  value={role.id}
                  label={role.name}
                  hint={role.description}
                  defaultChecked={person.roles.some((r) => r.id === role.id)}
                />
              ))}
            </fieldset>
          </AdminForm>
        </Panel>
        <div className="flex flex-col gap-6">
          <Panel title="Details">
            <Facts
              items={[
                ["Email", person.email],
                [
                  "Last sign-in",
                  person.lastLoginAt
                    ? dateTime.format(person.lastLoginAt)
                    : "Never",
                ],
              ]}
            />
          </Panel>
          {!person.authenticator && person.isActive && (
            <Panel
              title="Invitation"
              description="If they lost their link or it ran out (after 72 hours), make a new one and send it to them yourself."
            >
              <ReissueInviteForm userId={person.id} />
            </Panel>
          )}
          {person.authenticator && !self && (
            <Panel
              title="Lost phone"
              description="Removes their authenticator app and backup codes. At their next sign-in they set up the app again; their password stays."
            >
              <AdminForm
                action={resetAppAction.bind(null, person.id)}
                submit="Reset authenticator"
                variant="outline"
                confirm="Remove their authenticator? Only do this after checking it really is them asking."
              />
            </Panel>
          )}
          {!self && (
            <Panel
              title="Access"
              description={
                person.isActive
                  ? "Switching access off signs them out everywhere at once. Their past work stays in the activity log."
                  : "Their access is off. Switching it on lets them sign in again with their password and app."
              }
            >
              <AdminForm
                action={staffActiveAction.bind(
                  null,
                  person.id,
                  !person.isActive,
                )}
                submit={
                  person.isActive ? "Switch access off" : "Switch access on"
                }
                variant={person.isActive ? "outline" : "solid"}
                confirm={
                  person.isActive
                    ? `Switch off ${person.displayName}'s access?`
                    : undefined
                }
              />
            </Panel>
          )}
        </div>
      </div>
      <Panel title="Sign-ins" description="The latest 20, newest first.">
        {history.length === 0 ? (
          <Empty>No sign-ins yet.</Empty>
        ) : (
          <div className={table.wrap}>
            <table className={table.table}>
              <thead className={table.head}>
                <tr>
                  <th className={table.th}>When</th>
                  <th className={table.th}>Result</th>
                  <th className={table.th}>Address</th>
                  <th className={table.th}>Browser</th>
                </tr>
              </thead>
              <tbody>
                {history.map((row) => (
                  <tr key={row.id} className={table.row}>
                    <td className={cn(table.td, "whitespace-nowrap")}>
                      {dateTime.format(row.createdAt)}
                    </td>
                    <td className={table.td}>
                      {row.succeeded ? (
                        <Pill tone="emerald">Signed in</Pill>
                      ) : (
                        <Pill tone="garnet">
                          {failureWords[row.failureReason ?? ""] ?? "Failed"}
                        </Pill>
                      )}
                    </td>
                    <td className={table.td} dir="ltr">
                      {row.ipAddress ?? "—"}
                    </td>
                    <td className={table.td}>
                      {browserSummary(row.userAgent)}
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
