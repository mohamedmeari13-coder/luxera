"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { guarded } from "@/lib/admin/guard";
import { list, text } from "@/lib/admin/parse";
import { env } from "@/lib/env";
import type { FormState } from "@/lib/forms";
import { requestMeta } from "@/lib/security/request";
import {
  deleteRole,
  inviteStaff,
  reissueInvite,
  resetSecondStep,
  saveRole,
  setStaffActive,
  setStaffRoles,
} from "@/lib/staff/core";

const inviteLink = (token: string) => `${env().APP_URL}/admin/invite/${token}`;

/** Adds a staff member. The link is shown once, here; only its hash is kept. */
export async function inviteStaffAction(
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  let link = "";
  const result = await guarded("staff.manage", async (member) => {
    const { token } = await inviteStaff(await getDb(), {
      email: text(formData, "email"),
      displayName: text(formData, "name"),
      roleIds: list(formData, "role"),
      actorUserId: member.id,
      meta: await requestMeta(),
    });
    link = inviteLink(token);
    return "Invited. Send them this link yourself (it works once, for 72 hours). It is not shown again.";
  });
  return link ? { ...result, values: { link } } : result;
}

export async function reissueInviteAction(
  userId: string,
  ..._: [FormState, FormData]
): Promise<FormState> {
  let link = "";
  const result = await guarded("staff.manage", async (member) => {
    link = inviteLink(await reissueInvite(await getDb(), userId, member.id));
    return "New link made; the old one no longer works. Send it yourself; it is not shown again.";
  });
  return link ? { ...result, values: { link } } : result;
}

export async function staffRolesAction(
  userId: string,
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  return guarded("staff.manage", async (member) => {
    await setStaffRoles(
      await getDb(),
      userId,
      list(formData, "role"),
      member.id,
      await requestMeta(),
    );
    return "Roles saved. They apply from the person's next page.";
  });
}

export async function staffActiveAction(
  userId: string,
  active: boolean,
  ..._: [FormState, FormData]
): Promise<FormState> {
  return guarded("staff.manage", async (member) => {
    await setStaffActive(
      await getDb(),
      userId,
      active,
      member.id,
      await requestMeta(),
    );
    return active
      ? "Access switched back on."
      : "Access switched off and signed out everywhere.";
  });
}

export async function resetAppAction(
  userId: string,
  ..._: [FormState, FormData]
): Promise<FormState> {
  return guarded("staff.manage", async (member) => {
    await resetSecondStep(
      await getDb(),
      userId,
      member.id,
      await requestMeta(),
    );
    return "Authenticator removed. They set up a new one at their next sign-in.";
  });
}

export async function saveRoleAction(
  roleId: string | null,
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  let saved = "";
  const result = await guarded("staff.manage", async (member) => {
    saved = await saveRole(
      await getDb(),
      {
        id: roleId ?? undefined,
        name: text(formData, "name"),
        description: text(formData, "description"),
        permissions: list(formData, "permission"),
      },
      member.id,
      await requestMeta(),
    );
    return "Role saved. It applies from each holder's next page.";
  });
  if (result.status === "done" && !roleId)
    redirect(`/admin/roles/${saved}?created=1`);
  return result;
}

export async function deleteRoleAction(
  roleId: string,
  ..._: [FormState, FormData]
): Promise<FormState> {
  const result = await guarded("staff.manage", async (member) => {
    await deleteRole(await getDb(), roleId, member.id, await requestMeta());
  });
  if (result.status === "error") return result;
  redirect("/admin/roles?deleted=1");
}
