import { eq, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import { rateLimits } from "@/db/schema";

/*
 * Fixed-window counters in Postgres, shared by every server: "at most `limit` in `windowSeconds`".
 * Keys never hold an email or an address in clear: callers pass hashes.
 */

export type LimitResult = {
  allowed: boolean;
  retryAfterSeconds: number;
  /** Attempts still allowed in this window. */
  remaining: number;
};

/** Counts one attempt and says whether it is still within the limit. */
export async function countAttempt(
  db: Database,
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<LimitResult> {
  const window = sql`make_interval(secs => ${windowSeconds})`;
  const expired = sql`${rateLimits.expiresAt} <= now()`;
  const [row] = await db
    .insert(rateLimits)
    .values({ key, count: 1, expiresAt: sql`now() + ${window}` })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: {
        count: sql`CASE WHEN ${expired} THEN 1 ELSE ${rateLimits.count} + 1 END`,
        windowStartedAt: sql`CASE WHEN ${expired} THEN now() ELSE ${rateLimits.windowStartedAt} END`,
        expiresAt: sql`CASE WHEN ${expired} THEN now() + ${window} ELSE ${rateLimits.expiresAt} END`,
      },
    })
    .returning({
      count: rateLimits.count,
      retryAfter: sql<number>`greatest(0, ceil(extract(epoch from ${rateLimits.expiresAt} - now())))::int`,
    });
  const count = row?.count ?? 1;
  return {
    allowed: count <= limit,
    retryAfterSeconds: row?.retryAfter ?? windowSeconds,
    remaining: Math.max(0, limit - count),
  };
}

/** Whether the key is already over the limit, without counting. */
export async function isOverLimit(
  db: Database,
  key: string,
  limit: number,
): Promise<LimitResult> {
  const [row] = await db
    .select({
      count: rateLimits.count,
      retryAfter: sql<number>`greatest(0, ceil(extract(epoch from ${rateLimits.expiresAt} - now())))::int`,
    })
    .from(rateLimits)
    .where(sql`${rateLimits.key} = ${key} AND ${rateLimits.expiresAt} > now()`);
  if (!row) return { allowed: true, retryAfterSeconds: 0, remaining: limit };
  return {
    allowed: row.count < limit,
    retryAfterSeconds: row.retryAfter,
    remaining: Math.max(0, limit - row.count),
  };
}

export async function clearLimit(db: Database, key: string): Promise<void> {
  await db.delete(rateLimits).where(eq(rateLimits.key, key));
}
