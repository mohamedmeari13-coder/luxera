import { getDb } from "@/db";
import { databaseAnswers } from "@/lib/monitoring/health";

/*
 * For the host and the uptime monitor: 200 {"status":"ok"} when the store can serve pages, 503
 * {"status":"unavailable"} when its database doesn't answer within 3 seconds. It says nothing more
 * (no versions, no error text), since anyone can call it.
 */

export const dynamic = "force-dynamic";

export async function GET() {
  const ok = await databaseAnswers(getDb());
  return Response.json(
    { status: ok ? "ok" : "unavailable" },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
