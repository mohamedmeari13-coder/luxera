import type { Database } from "@/db/connect";
import { auditLogs } from "@/db/schema";
import type { RequestMeta } from "@/lib/auth/core";

/** Records what a customer did to their account (sign-in, password change…). Rows cannot be edited. */
export async function auditCustomer(
  db: Database,
  entry: {
    action: string;
    userId: string | null;
    meta: RequestMeta;
    entityType?: string;
    entityId?: string;
  },
): Promise<void> {
  await db.insert(auditLogs).values({
    actorType: "customer",
    actorUserId: entry.userId,
    action: entry.action,
    entityType: entry.entityType ?? "user",
    entityId: entry.entityId ?? entry.userId,
    ipAddress: entry.meta.ip,
    userAgent: entry.meta.userAgent?.slice(0, 300) ?? null,
  });
}

/** Records what a staff member did in the admin panel, with what changed. Rows cannot be edited. */
export async function auditStaff(
  db: Database,
  entry: {
    action: string;
    actorUserId: string;
    entityType: string;
    entityId: string;
    before?: Record<string, unknown>;
    after?: Record<string, unknown>;
    meta?: RequestMeta;
  },
): Promise<void> {
  await db.insert(auditLogs).values({
    actorType: "admin",
    actorUserId: entry.actorUserId,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    ipAddress: entry.meta?.ip ?? null,
    userAgent: entry.meta?.userAgent?.slice(0, 300) ?? null,
    changes:
      entry.before || entry.after
        ? { before: entry.before, after: entry.after }
        : null,
  });
}

/** Records what the store did on its own or on a provider's word (an order paid, a payment flagged). */
export async function auditSystem(
  db: Database,
  entry: {
    action: string;
    actorType?: "system" | "provider";
    entityType: string;
    entityId: string;
    details?: Record<string, unknown>;
  },
): Promise<void> {
  await db.insert(auditLogs).values({
    actorType: entry.actorType ?? "system",
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    changes: entry.details ? { after: entry.details } : null,
  });
}
