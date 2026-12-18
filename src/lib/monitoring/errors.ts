import "server-only";
import { count, desc, gte, lt } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";

/*
 * A small record of server errors, filled by src/instrumentation.ts and shown on the panel's
 * Security page, so problems are visible in the store itself even before an error-tracking service
 * is connected. The host's own log keeps the full error with its stack.
 *
 * Nothing about the visitor is kept: the address without its query string (which can carry an
 * email or a token), and the error's message with any email address in it blanked.
 */

const KEEP_DAYS = 30;
const PER_HOUR = 500;
const EMAIL = /[^\s@<>()"',;:]+@[^\s@<>()"',;:]+\.[^\s@<>()"',;:]+/g;

export type RequestInfo = { path: string; method: string };
export type RouteInfo = { routePath: string; routeType: string };

/** Saves one server error. Never throws: recording a problem must not cause another one. */
export async function recordServerError(
  db: Database,
  error: unknown,
  request: RequestInfo,
  context: RouteInfo,
  now = new Date(),
): Promise<boolean> {
  try {
    const err = (error ?? {}) as {
      name?: unknown;
      message?: unknown;
      digest?: unknown;
    };
    const name = typeof err.name === "string" ? err.name : "Error";
    const text =
      typeof err.message === "string" ? err.message : String(error ?? "");
    const message = `${name}: ${text}`.replace(EMAIL, "[email]").slice(0, 500);
    const [recent] = await db
      .select({ n: count() })
      .from(s.serverErrors)
      .where(
        gte(s.serverErrors.createdAt, new Date(now.getTime() - 3_600_000)),
      );
    if ((recent?.n ?? 0) >= PER_HOUR) return false;
    await db.insert(s.serverErrors).values({
      method: request.method.slice(0, 10),
      path: (request.path.split("?")[0] ?? "").slice(0, 300),
      route: context.routePath.slice(0, 200),
      kind: context.routeType.slice(0, 20),
      message,
      digest: typeof err.digest === "string" ? err.digest.slice(0, 40) : null,
      createdAt: now,
    });
    return true;
  } catch {
    // The database itself may be the problem; the error is still in the host's log.
    return false;
  }
}

export async function recentServerErrors(db: Database, limit = 20) {
  return db
    .select({
      id: s.serverErrors.id,
      method: s.serverErrors.method,
      path: s.serverErrors.path,
      route: s.serverErrors.route,
      kind: s.serverErrors.kind,
      message: s.serverErrors.message,
      digest: s.serverErrors.digest,
      createdAt: s.serverErrors.createdAt,
    })
    .from(s.serverErrors)
    .orderBy(desc(s.serverErrors.createdAt))
    .limit(limit);
}

export async function serverErrorCount(
  db: Database,
  since: Date,
): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(s.serverErrors)
    .where(gte(s.serverErrors.createdAt, since));
  return row?.n ?? 0;
}

/** Removes errors older than 30 days; run by the background jobs. */
export async function purgeServerErrors(
  db: Database,
  now = new Date(),
): Promise<number> {
  const removed = await db
    .delete(s.serverErrors)
    .where(
      lt(
        s.serverErrors.createdAt,
        new Date(now.getTime() - KEEP_DAYS * 86_400_000),
      ),
    )
    .returning({ id: s.serverErrors.id });
  return removed.length;
}
