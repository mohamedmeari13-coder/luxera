import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getDb } from "@/db";
import type { PermissionCode } from "@/lib/auth/permissions";
import {
  SECOND_STEP_MINUTES,
  SESSION_HOURS,
  can,
  endStaffSession,
  staffSession,
  type StaffMember,
} from "./core";

/*
 * Staff cookies, apart from the customer one. SameSite=Strict: a page on another site can never
 * send a request that carries them, so the admin panel cannot be driven from outside. On a deployed
 * site the names start with __Host- (HTTPS only, this exact host, not readable by scripts).
 */
const secure = process.env.NODE_ENV === "production";
export const STAFF_COOKIE = secure ? "__Host-lux_admin" : "lux_admin";
export const STEP_COOKIE = secure ? "__Host-lux_admin_step" : "lux_admin_step";

const base = {
  path: "/",
  httpOnly: true,
  secure,
  sameSite: "strict",
} as const;

/** This request's signed-in staff member, looked up once per request. */
export const getStaffSession = cache(
  async (): Promise<{ sessionId: string; member: StaffMember } | null> => {
    const token = (await cookies()).get(STAFF_COOKIE)?.value;
    if (!token) return null;
    return staffSession(await getDb(), token);
  },
);

/** For admin pages: the staff member, or the sign-in page. */
export async function requireStaff(): Promise<StaffMember> {
  const session = await getStaffSession();
  if (!session) redirect("/admin/sign-in");
  return session.member;
}

/** For admin actions: the staff member if they may do this, else null (the action says so). */
export async function staffWith(
  permission: PermissionCode,
): Promise<StaffMember | null> {
  const session = await getStaffSession();
  if (!session) redirect("/admin/sign-in");
  return can(session.member, permission) ? session.member : null;
}

export async function setStepCookie(token: string): Promise<void> {
  (await cookies()).set(STEP_COOKIE, token, {
    ...base,
    maxAge: SECOND_STEP_MINUTES * 60,
  });
}

export async function stepToken(): Promise<string | null> {
  return (await cookies()).get(STEP_COOKIE)?.value ?? null;
}

/** After the second step: the waiting cookie goes, the staff cookie comes. */
export async function setStaffCookie(token: string): Promise<void> {
  const jar = await cookies();
  jar.delete(STEP_COOKIE);
  jar.set(STAFF_COOKIE, token, { ...base, maxAge: SESSION_HOURS * 60 * 60 });
}

export async function signOutStaff(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(STAFF_COOKIE)?.value;
  if (token) await endStaffSession(await getDb(), token);
  jar.delete(STAFF_COOKIE);
  jar.delete(STEP_COOKIE);
}
