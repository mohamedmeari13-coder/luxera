import { and, desc, eq, gte, ilike, isNull, sql, type SQL } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";

/*
 * What the Security page reads: staff sign-ins, the activity log (which cannot be edited, by a
 * database rule) and alerts worked out from both. Nothing here changes anything.
 */

export const failureWords: Record<string, string> = {
  wrong_password: "Wrong email or password",
  not_staff: "Not a staff account",
  locked: "Blocked after too many tries",
  wrong_code: "Wrong authenticator code",
  second_step_tries: "Too many wrong codes",
};

/**
 * `key` names the alert for the staff email (one a day per alert, see lib/monitoring/staff-alerts):
 * red (garnet) alerts are emailed, amber (topaz) ones only shown.
 */
export type SecurityAlert = {
  key: string;
  tone: "garnet" | "topaz";
  text: string;
};

/** Thresholds for the store-side alerts (customers, payments, server errors). */
export const ALERT_LIMITS = {
  /** Customer accounts paused after wrong passwords from one address in a day. */
  lockedFromOneAddress: 3,
  /** Customer accounts paused in a day, from anywhere. */
  lockedInADay: 10,
  /** Failed card payments in a day: more can mean stolen cards being tried. */
  failedPayments: 10,
  /** Failed tries on one order in a day. */
  failedOnOneOrder: 3,
  /** Orders placed with one email address in a day. */
  ordersFromOneEmail: 5,
} as const;

export async function securityAlerts(
  db: Database,
  now = new Date(),
): Promise<SecurityAlert[]> {
  const day = new Date(now.getTime() - 86_400_000);
  const week = new Date(now.getTime() - 7 * 86_400_000);
  const [failures, locks, byIp, noApp, managers] = await Promise.all([
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(s.adminLoginHistory)
      .where(
        and(
          eq(s.adminLoginHistory.succeeded, false),
          gte(s.adminLoginHistory.createdAt, day),
        ),
      ),
    db
      .select({
        email: s.adminLoginHistory.email,
        at: sql<string>`max(${s.adminLoginHistory.createdAt})`,
      })
      .from(s.adminLoginHistory)
      .where(
        and(
          eq(s.adminLoginHistory.succeeded, false),
          sql`${s.adminLoginHistory.failureReason} IN ('locked', 'second_step_tries')`,
          gte(s.adminLoginHistory.createdAt, week),
        ),
      )
      .groupBy(s.adminLoginHistory.email),
    db
      .select({
        ip: s.adminLoginHistory.ipAddress,
        n: sql<number>`count(*)::int`,
      })
      .from(s.adminLoginHistory)
      .where(
        and(
          eq(s.adminLoginHistory.succeeded, false),
          gte(s.adminLoginHistory.createdAt, day),
        ),
      )
      .groupBy(s.adminLoginHistory.ipAddress)
      .having(sql`count(*) >= 10`),
    db
      .select({ name: s.adminUsers.displayName })
      .from(s.adminUsers)
      .leftJoin(s.twoFactors, eq(s.twoFactors.userId, s.adminUsers.userId))
      .where(
        and(eq(s.adminUsers.isActive, true), isNull(s.twoFactors.confirmedAt)),
      ),
    db
      .select({
        n: sql<number>`count(DISTINCT ${s.adminUserRoles.userId})::int`,
      })
      .from(s.adminUserRoles)
      .innerJoin(
        s.rolePermissions,
        eq(s.rolePermissions.roleId, s.adminUserRoles.roleId),
      )
      .innerJoin(s.adminUsers, eq(s.adminUsers.userId, s.adminUserRoles.userId))
      .where(
        and(
          eq(s.rolePermissions.permissionCode, "staff.manage"),
          eq(s.adminUsers.isActive, true),
        ),
      ),
  ]);
  const alerts: SecurityAlert[] = [];
  for (const row of byIp)
    alerts.push({
      key: `staff-signin-ip:${row.ip ?? "unknown"}`,
      tone: "garnet",
      text: `${row.n} failed sign-ins from one address (${row.ip ?? "unknown"}) in the last 24 hours. Someone may be guessing passwords; the address is slowed down automatically.`,
    });
  for (const row of locks)
    alerts.push({
      key: `staff-locked:${row.email}`,
      tone: "garnet",
      text: `Sign-in for ${row.email} was blocked after too many tries this week. If it was not them, reset their authenticator and ask them to choose a new password.`,
    });
  const failed = failures[0]?.n ?? 0;
  if (failed > 0 && byIp.length === 0 && locks.length === 0)
    alerts.push({
      key: "staff-signin-failed",
      tone: "topaz",
      text: `${failed} failed ${failed === 1 ? "sign-in" : "sign-ins"} in the last 24 hours.`,
    });
  if (noApp.length > 0)
    alerts.push({
      key: "staff-no-app",
      tone: "topaz",
      text: `Not finished setting up their authenticator app: ${noApp.map((row) => row.name).join(", ")}. They cannot open the panel until they do.`,
    });
  if ((managers[0]?.n ?? 0) < 2)
    alerts.push({
      key: "one-manager",
      tone: "topaz",
      text: "Only one person can manage staff. If they lose their phone and backup codes, nobody can let them back in; consider a second owner.",
    });
  return [...(await storeAlerts(db, now)), ...alerts];
}

/** Alerts about the store's side: server errors, customer sign-ins, payments and orders. */
async function storeAlerts(db: Database, now: Date): Promise<SecurityAlert[]> {
  const day = new Date(now.getTime() - 86_400_000);
  const [errors, locked, failedPayments, failedByOrder, busyEmails] =
    await Promise.all([
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(s.serverErrors)
        .where(gte(s.serverErrors.createdAt, day)),
      db
        .select({
          ip: s.auditLogs.ipAddress,
          accounts: sql<number>`count(DISTINCT ${s.auditLogs.entityId})::int`,
        })
        .from(s.auditLogs)
        .where(
          and(
            eq(s.auditLogs.action, "customer.sign_in_locked"),
            gte(s.auditLogs.createdAt, day),
          ),
        )
        .groupBy(s.auditLogs.ipAddress),
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(s.payments)
        .where(
          and(eq(s.payments.status, "failed"), gte(s.payments.updatedAt, day)),
        ),
      db
        .select({
          number: s.orders.number,
          n: sql<number>`count(*)::int`,
        })
        .from(s.payments)
        .innerJoin(s.orders, eq(s.orders.id, s.payments.orderId))
        .where(
          and(eq(s.payments.status, "failed"), gte(s.payments.updatedAt, day)),
        )
        .groupBy(s.orders.number)
        .having(sql`count(*) >= ${ALERT_LIMITS.failedOnOneOrder}`)
        .orderBy(desc(sql`count(*)`))
        .limit(5),
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(s.orders)
        .where(gte(s.orders.placedAt, day))
        .groupBy(s.orders.email)
        .having(sql`count(*) >= ${ALERT_LIMITS.ordersFromOneEmail}`),
    ]);
  const alerts: SecurityAlert[] = [];
  const errorCount = errors[0]?.n ?? 0;
  if (errorCount > 0)
    alerts.push({
      key: "server-errors",
      tone: "garnet",
      text: `${errorCount} server ${errorCount === 1 ? "problem" : "problems"} in the last 24 hours: a visitor saw an error page or a form failed. See Server problems below; the reference matches the one on the visitor's error page.`,
    });
  const lockedTotal = locked.reduce((sum, row) => sum + row.accounts, 0);
  const fromOne = locked.filter(
    (row) => row.accounts >= ALERT_LIMITS.lockedFromOneAddress,
  );
  for (const row of fromOne)
    alerts.push({
      key: `customer-locked-ip:${row.ip ?? "unknown"}`,
      tone: "garnet",
      text: `${row.accounts} customer accounts were paused after too many wrong passwords from one address (${row.ip ?? "unknown"}) in the last 24 hours. Someone may be trying passwords from a leak; the accounts open again by themselves after 15 minutes.`,
    });
  if (fromOne.length === 0 && lockedTotal >= ALERT_LIMITS.lockedInADay)
    alerts.push({
      key: "customer-locked-many",
      tone: "garnet",
      text: `${lockedTotal} customer accounts were paused after too many wrong passwords in the last 24 hours, more than usual. Someone may be trying passwords from a leak.`,
    });
  else if (fromOne.length === 0 && lockedTotal > 0)
    alerts.push({
      key: "customer-locked",
      tone: "topaz",
      text: `${lockedTotal} customer ${lockedTotal === 1 ? "account was" : "accounts were"} paused for 15 minutes after too many wrong passwords in the last 24 hours.`,
    });
  const failedCount = failedPayments[0]?.n ?? 0;
  if (failedCount >= ALERT_LIMITS.failedPayments)
    alerts.push({
      key: "payments-failed",
      tone: "garnet",
      text: `${failedCount} card payments failed in the last 24 hours, more than usual. This can mean someone is testing stolen cards: look at the orders below and tell the payment provider.`,
    });
  if (failedByOrder.length > 0)
    alerts.push({
      key: "payments-failed-orders",
      tone: failedCount >= ALERT_LIMITS.failedPayments ? "garnet" : "topaz",
      text: `Several failed payments on ${failedByOrder.length === 1 ? "one order" : "these orders"}: ${failedByOrder.map((row) => `${row.number} (${row.n})`).join(", ")}. Check them before sending anything.`,
    });
  if (busyEmails.length > 0)
    alerts.push({
      key: "orders-one-email",
      tone: "topaz",
      text: `${busyEmails.length === 1 ? "One email address" : `${busyEmails.length} email addresses`} placed ${ALERT_LIMITS.ordersFromOneEmail} or more orders in the last 24 hours. It may be a keen customer, or someone trying cards: check before sending.`,
    });
  return alerts;
}

export async function signInHistory(db: Database, limit = 60) {
  return db
    .select({
      id: s.adminLoginHistory.id,
      email: s.adminLoginHistory.email,
      succeeded: s.adminLoginHistory.succeeded,
      failureReason: s.adminLoginHistory.failureReason,
      secondStepUsed: s.adminLoginHistory.secondStepUsed,
      ipAddress: s.adminLoginHistory.ipAddress,
      userAgent: s.adminLoginHistory.userAgent,
      createdAt: s.adminLoginHistory.createdAt,
      name: s.adminUsers.displayName,
    })
    .from(s.adminLoginHistory)
    .leftJoin(s.adminUsers, eq(s.adminUsers.userId, s.adminLoginHistory.userId))
    .orderBy(desc(s.adminLoginHistory.createdAt))
    .limit(limit);
}

export const ACTIVITY_PAGE = 50;

export async function activityLog(
  db: Database,
  filter: {
    who?: "admin" | "system" | "customer" | "provider";
    q?: string;
    page?: number;
  },
) {
  const conditions: SQL[] = [];
  if (filter.who) conditions.push(eq(s.auditLogs.actorType, filter.who));
  const q = filter.q?.trim();
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conditions.push(
      sql`(${ilike(s.auditLogs.action, like)} OR ${ilike(s.auditLogs.entityId, like)} OR ${ilike(s.adminUsers.displayName, like)})`,
    );
  }
  const where = conditions.length ? and(...conditions) : undefined;
  const [count] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.auditLogs)
    .leftJoin(s.adminUsers, eq(s.adminUsers.userId, s.auditLogs.actorUserId))
    .where(where);
  const total = count?.n ?? 0;
  const pages = Math.max(1, Math.ceil(total / ACTIVITY_PAGE));
  const page = Math.min(Math.max(1, filter.page ?? 1), pages);
  const rows = await db
    .select({
      id: s.auditLogs.id,
      actorType: s.auditLogs.actorType,
      action: s.auditLogs.action,
      entityType: s.auditLogs.entityType,
      entityId: s.auditLogs.entityId,
      ipAddress: s.auditLogs.ipAddress,
      changes: s.auditLogs.changes,
      createdAt: s.auditLogs.createdAt,
      actor: s.adminUsers.displayName,
      actorEmail: s.users.email,
    })
    .from(s.auditLogs)
    .leftJoin(s.adminUsers, eq(s.adminUsers.userId, s.auditLogs.actorUserId))
    .leftJoin(s.users, eq(s.users.id, s.auditLogs.actorUserId))
    .where(where)
    .orderBy(desc(s.auditLogs.createdAt), desc(s.auditLogs.id))
    .limit(ACTIVITY_PAGE)
    .offset((page - 1) * ACTIVITY_PAGE);
  return { rows, total, pages, page };
}

/** "Mozilla/5.0 (Windows NT 10.0…) … Chrome/140…" → "Chrome on Windows". */
export function browserSummary(agent: string | null): string {
  if (!agent) return "—";
  const browser = /Edg\//.test(agent)
    ? "Edge"
    : /Firefox\//.test(agent)
      ? "Firefox"
      : /Chrome\//.test(agent)
        ? "Chrome"
        : /Safari\//.test(agent)
          ? "Safari"
          : "A browser";
  const system = /iPhone|iPad/.test(agent)
    ? "iPhone or iPad"
    : /Android/.test(agent)
      ? "Android"
      : /Windows/.test(agent)
        ? "Windows"
        : /Mac OS X/.test(agent)
          ? "Mac"
          : /Linux/.test(agent)
            ? "Linux"
            : null;
  return system ? `${browser} on ${system}` : browser;
}
