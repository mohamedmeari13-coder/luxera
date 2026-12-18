import "server-only";
import type { Database } from "@/db/connect";
import { invoiceWhenPaid } from "@/lib/invoicing/service";
import { rewardPaidOrder } from "@/lib/marketing/loyalty";
import { notifyOrderPaid } from "@/lib/messages/service";
import type { Resolver } from "./core";
import { adapterFor } from "./registry";

/** Adapters built from this server's keys for its payment mode. */
export const resolver: Resolver = (code) => adapterFor(code);

/**
 * Runs once, when an order is first marked paid: its tax invoice (when tax documents are on), its
 * loyalty points and referral rewards, then the confirmation message (email, and the phone too when
 * the customer asked for updates there).
 */
export function onOrderPaid(db: Database) {
  return async (orderId: string): Promise<void> => {
    await invoiceWhenPaid(db, orderId);
    try {
      await rewardPaidOrder(db, orderId);
    } catch (error) {
      // The background job gives the points later; the payment itself is never held up.
      console.error("loyalty points failed", error);
    }
    await notifyOrderPaid(db, orderId);
  };
}
