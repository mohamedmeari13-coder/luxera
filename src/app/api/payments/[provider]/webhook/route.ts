import { getDb } from "@/db";
import { handleWebhook, isProviderCode } from "@/lib/payments/core";
import { paymentMode } from "@/lib/payments/registry";
import { onOrderPaid, resolver } from "@/lib/payments/service";
import { countAttempt } from "@/lib/security/rate-limit";
import { sha256 } from "@/lib/security/tokens";

/*
 * Where providers report payments: /api/payments/{stripe|paypal|payplus|cardcom|tranzila|grow}/webhook.
 * Every message is checked (signature, or the payment's secret callback key plus a server-to-server
 * lookup), stored once by its event id, and only then applied. Answers carry no details.
 */

export const dynamic = "force-dynamic";

const MAX_BODY = 256 * 1024;

export async function POST(
  request: Request,
  { params }: RouteContext<"/api/payments/[provider]/webhook">,
) {
  const { provider } = await params;
  if (!isProviderCode(provider)) return reply(404, "unknown provider");
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_BODY) return reply(413, "too large");
  const rawBody = await request.text();
  if (rawBody.length > MAX_BODY) return reply(413, "too large");

  const db = await getDb();
  const ip =
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown";
  const limit = await countAttempt(
    db,
    `webhook:${provider}:${sha256(ip)}`,
    300,
    60,
  );
  if (!limit.allowed) return reply(429, "slow down");

  const result = await handleWebhook(
    db,
    provider,
    paymentMode(),
    {
      headers: request.headers,
      rawBody,
      query: new URL(request.url).searchParams,
    },
    resolver,
    onOrderPaid(db),
  );
  return reply(result.status, result.body);
}

function reply(status: number, body: string) {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
