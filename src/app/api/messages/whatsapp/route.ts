import { timingSafeEqual } from "node:crypto";
import { getDb } from "@/db";
import { whatsappSettings } from "@/lib/messages/config";
import { applyReport } from "@/lib/messages/outbox";
import { metaSignatureValid } from "@/lib/messages/transports";

/*
 * Meta's reports for WhatsApp messages (sent, delivered, read, failed).
 * - GET: Meta checks the address when it is registered, repeating WHATSAPP_VERIFY_TOKEN.
 * - POST: each report is signed with the app secret (X-Hub-Signature-256) over the raw body; an
 *   unsigned or mis-signed report is refused. Without WHATSAPP_APP_SECRET every report is refused.
 * Customers' replies are not read here: conversations happen in the WhatsApp Business app.
 */

export const dynamic = "force-dynamic";

function same(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function GET(request: Request) {
  const settings = whatsappSettings().settings;
  const query = new URL(request.url).searchParams;
  if (
    settings?.verifyToken &&
    query.get("hub.mode") === "subscribe" &&
    same(query.get("hub.verify_token") ?? "", settings.verifyToken)
  )
    return new Response(query.get("hub.challenge") ?? "", {
      headers: { "Content-Type": "text/plain" },
    });
  return new Response("forbidden", { status: 403 });
}

type Report = {
  entry?: Array<{
    changes?: Array<{
      value?: {
        statuses?: Array<{
          id?: string;
          status?: string;
          timestamp?: string;
          errors?: Array<{ code?: number; title?: string }>;
        }>;
      };
    }>;
  }>;
};

const statuses: Record<string, "sent" | "delivered" | "read" | "failed"> = {
  sent: "sent",
  delivered: "delivered",
  read: "read",
  failed: "failed",
};

export async function POST(request: Request) {
  const settings = whatsappSettings().settings;
  if (!settings?.appSecret) return new Response("not found", { status: 404 });
  const raw = await request.text();
  if (raw.length > 200_000) return new Response("too large", { status: 413 });
  if (
    !metaSignatureValid(
      settings.appSecret,
      raw,
      request.headers.get("x-hub-signature-256"),
    )
  )
    return new Response("forbidden", { status: 403 });
  let body: Report;
  try {
    body = JSON.parse(raw) as Report;
  } catch {
    return new Response("bad request", { status: 400 });
  }
  const db = await getDb();
  for (const entry of body.entry ?? [])
    for (const change of entry.changes ?? [])
      for (const report of change.value?.statuses ?? []) {
        const status = statuses[report.status ?? ""];
        if (!status || !report.id) continue;
        const error = report.errors?.[0];
        await applyReport(db, {
          provider: "whatsapp",
          providerMessageId: report.id,
          status,
          at: report.timestamp
            ? new Date(Number(report.timestamp) * 1000)
            : undefined,
          error:
            status === "failed"
              ? `WhatsApp: ${error?.title ?? "not delivered"}${error?.code ? ` (${error.code})` : ""}.`
              : undefined,
        });
      }
  return new Response(null, { status: 200 });
}
