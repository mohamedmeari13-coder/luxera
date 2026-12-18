import "server-only";
import { sql } from "drizzle-orm";
import type { Database } from "@/db/connect";

/**
 * Whether the database answers a trivial query within the time limit. Never throws: a database
 * that is down, misconfigured or too slow is simply "no". Used by /api/health.
 */
export async function databaseAnswers(
  db: Database | Promise<Database>,
  timeoutMs = 3000,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooSlow = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
  });
  const check = (async () => {
    await (await db).execute(sql`select 1`);
    return true as const;
  })().catch(() => false as const);
  try {
    return await Promise.race([check, tooSlow]);
  } finally {
    clearTimeout(timer);
  }
}
