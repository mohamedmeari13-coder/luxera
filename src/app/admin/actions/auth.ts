"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { field, isEmail, secret, type FormState } from "@/lib/forms";
import { requestMeta } from "@/lib/security/request";
import {
  acceptInvite,
  completeSecondStep,
  createBackupCodes,
  endStaffSessions,
  startStaffSignIn,
} from "@/lib/staff/core";
import {
  getStaffSession,
  requireStaff,
  setStaffCookie,
  setStepCookie,
  signOutStaff,
  stepToken,
} from "@/lib/staff/session";

export async function staffSignIn(
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  const email = field(formData, "email");
  const password = secret(formData, "password");
  const values = { email };
  if (!isEmail(email) || !password)
    return {
      status: "error",
      message: "Enter your work email and password.",
      fields: {
        ...(!isEmail(email) ? { email: "Enter your work email." } : {}),
        ...(!password ? { password: "Enter your password." } : {}),
      },
      values,
    };
  const result = await startStaffSignIn(
    await getDb(),
    email,
    password,
    await requestMeta(),
  );
  if (result.kind === "locked")
    return {
      status: "error",
      message: `Too many attempts. Try again in ${Math.max(1, Math.ceil(result.retryAfterSeconds / 60))} minutes.`,
      values,
    };
  if (result.kind === "wrong")
    return {
      status: "error",
      message:
        "That email and password do not match a staff account. Check both and try again.",
      values,
    };
  await setStepCookie(result.token);
  redirect("/admin/sign-in/code");
}

export async function staffSecondStep(
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  const token = await stepToken();
  if (!token) redirect("/admin/sign-in?expired=1");
  const code = field(formData, "code");
  if (!code)
    return {
      status: "error",
      message: "Enter the 6-digit code from your authenticator app.",
      fields: { code: "Enter the code." },
    };
  const result = await completeSecondStep(
    await getDb(),
    token,
    code,
    await requestMeta(),
  );
  if (result.kind === "expired") redirect("/admin/sign-in?expired=1");
  if (result.kind === "wrong")
    return {
      status: "error",
      message:
        result.triesLeft > 0
          ? `That code is not right. Codes change every 30 seconds: use the one showing now. ${result.triesLeft} ${result.triesLeft === 1 ? "try" : "tries"} left.`
          : "That code is not right. Sign in again to get new tries.",
      fields: { code: "Enter the code showing now." },
    };
  await setStaffCookie(result.token);
  redirect(result.justEnrolled ? "/admin/account?setup=1" : "/admin");
}

export async function staffSignOut(): Promise<void> {
  await signOutStaff();
  redirect("/admin/sign-in");
}

/** Ends every sign-in of this person, on every device, then this one. */
export async function staffSignOutEverywhere(): Promise<void> {
  const session = await getStaffSession();
  if (session) await endStaffSessions(await getDb(), session.member.id);
  await signOutStaff();
  redirect("/admin/sign-in");
}

export async function acceptStaffInvite(
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  const token = field(formData, "token");
  const password = secret(formData, "password");
  const result = await acceptInvite(await getDb(), token, password);
  if (result.kind === "invalid")
    return {
      status: "error",
      message:
        "This invitation link has expired or was already used. Ask the person who invited you for a new one.",
    };
  if (result.kind === "password")
    return {
      status: "error",
      message: result.problem,
      fields: { password: result.problem },
    };
  redirect("/admin/sign-in?welcome=1");
}

export type BackupCodesState = FormState & { codes?: string[] };

export async function makeBackupCodes(
  _state: BackupCodesState,
  formData: FormData,
): Promise<BackupCodesState> {
  const member = await requireStaff();
  const code = field(formData, "code");
  const codes = await createBackupCodes(await getDb(), member.id, code || null);
  if (!codes)
    return {
      status: "error",
      message:
        "Enter the 6-digit code showing in your authenticator app now to make new backup codes.",
      fields: { code: "Enter the code showing now." },
    };
  return {
    status: "done",
    message:
      "Here are your backup codes. Keep them somewhere safe: they are shown only this once.",
    codes,
  };
}
