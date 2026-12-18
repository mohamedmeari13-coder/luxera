"use server";

import { getDb } from "@/db";
import { guarded } from "@/lib/admin/guard";
import { text } from "@/lib/admin/parse";
import type { FormState } from "@/lib/forms";
import {
  InvoicingRefused,
  issueCreditNote,
  issueInvoice,
  settleUnknown,
} from "@/lib/invoicing/core";
import { invoiceResolver } from "@/lib/invoicing/keys";

type Rest = [FormState, FormData];

const outcome = (
  status: string,
  number: string | null,
  error: string | null,
) =>
  status === "issued"
    ? `Issued: number ${number}.`
    : status === "unknown"
      ? "Morning did not answer in time, so it is not known whether the document was made. Check in Morning, then record what you found below."
      : `Not issued: ${error ?? "no reason given"}.`;

export async function issueInvoiceAction(orderId: string, ..._: Rest) {
  return guarded("orders.edit", async (member) => {
    const row = await issueInvoice(
      await getDb(),
      invoiceResolver,
      orderId,
      member.id,
    );
    // Returned rather than thrown, so the page refreshes and shows the new record.
    const message = outcome(row.status, row.number, row.error);
    return row.status === "issued"
      ? message
      : { status: "error" as const, message };
  });
}

export async function issueCreditAction(refundId: string, ..._: Rest) {
  return guarded("orders.refund", async (member) => {
    const row = await issueCreditNote(
      await getDb(),
      invoiceResolver,
      refundId,
      member.id,
    );
    // Returned rather than thrown, so the page refreshes and shows the new record.
    const message = outcome(row.status, row.number, row.error);
    return row.status === "issued"
      ? message
      : { status: "error" as const, message };
  });
}

export async function settleDocumentAction(
  documentId: string,
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  return guarded("orders.edit", async (member) => {
    const found = text(formData, "found");
    if (found !== "issued" && found !== "not_issued")
      throw new InvoicingRefused("Say what Morning shows.");
    await settleUnknown(
      await getDb(),
      documentId,
      found === "issued"
        ? { issuedNumber: text(formData, "number") }
        : "not_issued",
      member.id,
    );
    return found === "issued"
      ? "Number recorded."
      : "Recorded as not issued. It can be issued again.";
  });
}
