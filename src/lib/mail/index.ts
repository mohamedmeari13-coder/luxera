import "server-only";
import type { Database } from "@/db/connect";
import type { Locale } from "@/i18n/config";
import { LOCAL_OUTBOX, sendDirect } from "@/lib/messages/outbox";
import { channelsAvailable, currentDelivery } from "@/lib/messages/service";

/*
 * Account emails (confirm the address, a new-password link). They carry a one-time link, so they are
 * sent at once rather than queued (src/lib/messages/outbox.ts): the log keeps the words without the
 * link. On a developer machine they land in the local outbox (/{lang}/dev/outbox) with the link, so
 * every flow can be tried; a deployed site without an email service says so instead of claiming a
 * message was sent.
 */
export { LOCAL_OUTBOX };

export function mailIsAvailable(): boolean {
  return channelsAvailable().email;
}

export type AccountMail = "verifyEmail" | "accountExists" | "resetPassword";

/** What the log keeps of an email: the local outbox page shows it. */
export type RenderedMail = {
  subject: string;
  paragraphs: string[];
  details?: string[];
  action?: { label: string; url: string };
};

/** Sends an account email, or says it cannot (no email service on a deployed site). */
export async function sendAccountMail(
  db: Database,
  input: {
    to: string;
    userId: string | null;
    locale: Locale;
    template: AccountMail;
    brand: string;
    url: string;
  },
): Promise<"sent" | "unavailable" | "failed"> {
  return sendDirect(db, currentDelivery(), {
    template: input.template,
    channel: "email",
    recipient: input.to,
    locale: input.locale,
    userId: input.userId,
    data: { url: input.url },
  });
}
