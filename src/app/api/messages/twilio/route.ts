import { getDb } from "@/db";
import { env } from "@/lib/env";
import { twilioSettings } from "@/lib/messages/config";
import { applyReport } from "@/lib/messages/outbox";
import { twilioSignatureValid } from "@/lib/messages/transports";

/*
 * Twilio's delivery reports for text messages. Each one is signed with the account's auth token
 * over the address it called and its fields; an unsigned or mis-signed report is refused. Twilio
 * only calls this when the store's address is https (APP_URL), so it is never asked on a laptop.
 */

export const dynamic = "force-dynamic";

const statuses: Record<string, "sent" | "delivered" | "read" | "failed"> = {
  sent: "sent",
  delivered: "delivered",
  read: "read",
  undelivered: "failed",
  failed: "failed",
};

export async function POST(request: Request) {
  const settings = twilioSettings().settings;
  if (!settings) return new Response("not found", { status: 404 });
  const raw = await request.text();
  if (raw.length > 20_000) return new Response("too large", { status: 413 });
  const params = Object.fromEntries(new URLSearchParams(raw));
  const url = `${env().APP_URL}${new URL(request.url).pathname}${new URL(request.url).search}`;
  if (
    !twilioSignatureValid(
      settings.authToken,
      url,
      params,
      request.headers.get("x-twilio-signature"),
    )
  )
    return new Response("forbidden", { status: 403 });
  const status = statuses[params.MessageStatus ?? ""];
  const id = params.MessageSid;
  if (status && id)
    await applyReport(await getDb(), {
      provider: "twilio",
      providerMessageId: id,
      status,
      error:
        status === "failed"
          ? `Twilio reported ${params.MessageStatus}${params.ErrorCode ? ` (error ${params.ErrorCode})` : ""}.`
          : undefined,
    });
  return new Response(null, { status: 204 });
}
