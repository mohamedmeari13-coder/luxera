import type { Metadata } from "next";
import { staffSignOut, staffSignOutEverywhere } from "@/app/admin/actions/auth";
import { BackupCodesForm } from "@/components/admin/AuthForms";
import { Facts, PageHeader, Panel, Pill } from "@/components/admin/ui";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { getDb } from "@/db";
import { permissionList } from "@/lib/auth/permissions";
import { backupCodeState, listStaff } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Your account" };

export default async function AdminAccountPage({
  searchParams,
}: PageProps<"/admin/account">) {
  const member = await requireStaff();
  const db = await getDb();
  const query = await searchParams;
  const [codes, people] = await Promise.all([
    backupCodeState(db, member.id),
    listStaff(db),
  ]);
  const me = people.find((person) => person.id === member.id);
  const firstCodes =
    codes !== null && codes.left === 0 && codes.freshlyEnrolled;
  return (
    <>
      <PageHeader
        title="Your account"
        description="Your sign-in, your backup codes and what your role lets you do."
      />
      {query.setup && (
        <Notice tone="emerald" title="Your authenticator app is set up">
          From now on, signing in asks for its code. Make your backup codes
          below now, in case your phone is lost or out of battery.
        </Notice>
      )}
      <div className="grid gap-6 xl:grid-cols-2">
        <Panel title="You">
          <Facts
            items={[
              ["Name", member.displayName],
              ["Email", member.email],
              [
                "Roles",
                <span key="roles" className="flex flex-wrap gap-1.5">
                  {me?.roles.map((role) => (
                    <Pill key={role.id}>{role.name}</Pill>
                  ))}
                </span>,
              ],
            ]}
          />
        </Panel>
        <Panel
          title="Backup codes"
          description={
            codes === null
              ? undefined
              : codes.left === 0
                ? "You have no unused backup codes."
                : `You have ${codes.left} unused backup ${codes.left === 1 ? "code" : "codes"}.`
          }
        >
          <BackupCodesForm needsCode={!firstCodes} />
        </Panel>
        <Panel
          title="Sign out"
          description="Signing out everywhere ends your sign-ins on every computer and phone, for example after using a shared computer."
        >
          <div className="flex flex-wrap gap-3">
            <form action={staffSignOut}>
              <Button type="submit" size="sm" variant="outline">
                Sign out
              </Button>
            </form>
            <form action={staffSignOutEverywhere}>
              <Button type="submit" size="sm" variant="outline">
                Sign out everywhere
              </Button>
            </form>
          </div>
        </Panel>
        <Panel title="What your role lets you do">
          <ul className="flex flex-col gap-1.5 text-[0.9375rem]">
            {permissionList
              .filter((permission) => member.permissions.has(permission.code))
              .map((permission) => (
                <li key={permission.code}>{permission.description}</li>
              ))}
          </ul>
        </Panel>
      </div>
    </>
  );
}
