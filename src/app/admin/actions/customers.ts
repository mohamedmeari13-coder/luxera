"use server";

import { getDb } from "@/db";
import { completeDeletion } from "@/lib/account/deletion";
import { addCustomerNote, setCustomerStatus } from "@/lib/admin/customers";
import { guarded } from "@/lib/admin/guard";
import { text } from "@/lib/admin/parse";
import type { FormState } from "@/lib/forms";

export async function customerStatusAction(
  userId: string,
  status: "active" | "suspended",
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  return guarded("customers.edit", async (member) => {
    await setCustomerStatus(
      await getDb(),
      userId,
      status,
      text(formData, "reason"),
      member.id,
    );
    return status === "suspended"
      ? "Suspended and signed out everywhere."
      : "The account is open again.";
  });
}

export async function customerNoteAction(
  userId: string,
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  return guarded("customers.view", async (member) => {
    await addCustomerNote(
      await getDb(),
      userId,
      text(formData, "body"),
      member.id,
    );
    return "Note added.";
  });
}

/** Erases a customer's personal details after their own request (orders stay, for the tax records). */
export async function eraseCustomerAction(
  userId: string,
  _state: FormState,
  _formData: FormData,
): Promise<FormState> {
  return guarded("customers.edit", async (member) => {
    await completeDeletion(await getDb(), userId, member.id);
    return "The personal details are erased. The orders stay for the tax records.";
  });
}
