import { getDb } from "@/db";
import { countAttempt } from "@/lib/security/rate-limit";
import { sha256 } from "@/lib/security/tokens";
import { isCarrierCode } from "@/lib/shipping/capabilities";
import { handleCarrierWebhook } from "@/lib/shipping/core";
import { shippingMode } from "@/lib/shipping/registry";
import { carrierResolver, onShipmentNotice } from "@/lib/shipping/service";

/*
 * Where carriers push tracking changes: /api/shipping/{ups|fedex}/webhook. FedEx pushes are signed
 * and checked; UPS pushes cannot be, so for both a push only makes the store ask the carrier's own
 * tracking API about a parcel it already knows. Each push is stored once; answers carry no details.
 */

export const dynamic = "force-dynamic";

const MAX_BODY = 256 * 1024;

export async function POST(
  request: Request,
  { params }: RouteContext<"/api/shipping/[carrier]/webhook">,
) {
  const { carrier } = await params;
  if (!isCarrierCode(carrier)) return reply(404, "unknown carrier");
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
    `carrier-webhook:${carrier}:${sha256(ip)}`,
    300,
    60,
  );
  if (!limit.allowed) return reply(429, "slow down");

  const result = await handleCarrierWebhook(
    db,
    carrier,
    shippingMode(),
    { headers: request.headers, rawBody },
    carrierResolver,
    onShipmentNotice(db),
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
