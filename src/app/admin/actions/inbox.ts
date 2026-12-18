"use server";

import { getDb } from "@/db";
import { guarded } from "@/lib/admin/guard";
import { auditStaff } from "@/lib/audit";
import { isContactStatus, setContactStatus } from "@/lib/content/contact";
import type { FormState } from "@/lib/forms";

export async function contactStatusAction(
  id: string,
  status: string,
  _state: FormState,
  _formData: FormData,
): Promise<FormState> {
  return guarded("customers.view", async (member) => {
    if (!isContactStatus(status))
      return { status: "error", message: "Unknown status." };
    const db = await getDb();
    const row = await setContactStatus(db, id, status, member.id);
    if (!row)
      return { status: "error", message: "This message no longer exists." };
    await auditStaff(db, {
      action: "contact_message.status",
      actorUserId: member.id,
      entityType: "contact_message",
      entityId: id,
      after: { status },
    });
    return { status: "idle" };
  });
}
