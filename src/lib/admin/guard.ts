import "server-only";
import { refresh } from "next/cache";
import type { PermissionCode } from "@/lib/auth/permissions";
import type { FormState } from "@/lib/forms";
import type { StaffMember } from "@/lib/staff/core";
import { staffWith } from "@/lib/staff/session";

/**
 * Runs an admin action for someone whose role includes `permission`. A refusal from the store's
 * rules (any error named "…Refused") comes back as the form's message; anything else is a real
 * failure and is thrown. The page is refreshed after a change.
 */
export async function guarded(
  permission: PermissionCode,
  work: (member: StaffMember) => Promise<FormState | string | void>,
): Promise<FormState> {
  const member = await staffWith(permission);
  if (!member)
    return {
      status: "error",
      message:
        "Your role does not include this. Ask the person who manages staff if you need it.",
    };
  try {
    const result = await work(member);
    refresh();
    if (typeof result === "string") return { status: "done", message: result };
    return result ?? { status: "done", message: "Saved." };
  } catch (error) {
    if (error instanceof Error && /Refused$/.test(error.name))
      return { status: "error", message: error.message };
    throw error;
  }
}

export { AdminRefused } from "./guard-errors";
