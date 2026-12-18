"use client";

import {
  inviteStaffAction,
  reissueInviteAction,
} from "@/app/admin/actions/staff";
import { AdminForm, Check, Input } from "@/components/admin/forms";
import { LinkOnce } from "@/components/admin/LinkOnce";

type RoleChoice = { id: string; name: string; description: string };

export function InviteStaffForm({ roles }: { roles: RoleChoice[] }) {
  return (
    <AdminForm action={inviteStaffAction} submit="Invite" resetOnDone>
      {(state) => (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Name" name="name" maxLength={80} required />
            <Input
              label="Work email"
              name="email"
              type="email"
              dir="ltr"
              required
            />
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">Roles</legend>
            {roles.map((role) => (
              <Check
                key={role.id}
                name="role"
                value={role.id}
                label={role.name}
                hint={role.description}
              />
            ))}
          </fieldset>
          <LinkOnce state={state} />
        </>
      )}
    </AdminForm>
  );
}

export function ReissueInviteForm({ userId }: { userId: string }) {
  return (
    <AdminForm
      action={reissueInviteAction.bind(null, userId)}
      submit="Make a new invitation link"
      variant="outline"
      confirm="Make a new link? The old one stops working."
    >
      {(state) => <LinkOnce state={state} />}
    </AdminForm>
  );
}
