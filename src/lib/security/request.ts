import "server-only";
import { headers } from "next/headers";
import type { RequestMeta } from "@/lib/auth/core";
import { clientAddress } from "./origin";

/**
 * Who is asking, for attempt limits and sign-in records. The address comes from Cloudflare or the
 * host's proxy; with ORIGIN_SECRET set, only from Cloudflare (see ./origin.ts).
 */
export async function requestMeta(): Promise<RequestMeta> {
  const h = await headers();
  return {
    ip: clientAddress((name) => h.get(name)),
    userAgent: h.get("user-agent"),
  };
}
