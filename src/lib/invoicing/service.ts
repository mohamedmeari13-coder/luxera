import "server-only";
import type { Database } from "@/db/connect";
import { taxSettings } from "@/lib/tax/settings";
import { InvoicingRefused, issueCreditNote, issueInvoice } from "./core";
import { invoiceResolver } from "./keys";

/*
 * The moments a tax document is issued on its own: an order's payment confirmed, a refund done.
 * Neither may hold up the payment or the refund: a document that cannot be issued now is left for
 * the background job or for staff, and the reason is kept on the order.
 */

export async function invoiceWhenPaid(
  db: Database,
  orderId: string,
): Promise<void> {
  try {
    const { invoicing } = await taxSettings(db);
    if (!invoicing.enabled) return;
    await issueInvoice(db, invoiceResolver, orderId, null);
  } catch (error) {
    if (error instanceof InvoicingRefused) return;
    console.error("[invoicing] invoice not issued:", error);
  }
}

/** A sentence for staff about the credit note that followed a refund, or "" when none applies. */
export async function creditAfterRefund(
  db: Database,
  refundId: string,
  actorUserId: string,
): Promise<string> {
  const { invoicing } = await taxSettings(db);
  if (!invoicing.enabled) return "";
  try {
    const note = await issueCreditNote(
      db,
      invoiceResolver,
      refundId,
      actorUserId,
    );
    return note.status === "issued"
      ? ` Credit invoice ${note.number} issued.`
      : ` The credit invoice was not issued: ${note.error ?? "see the order's tax documents"}.`;
  } catch (error) {
    if (error instanceof InvoicingRefused) return ` ${error.message}`;
    throw error;
  }
}
