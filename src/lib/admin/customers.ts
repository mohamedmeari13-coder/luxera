import { and, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { auditStaff } from "@/lib/audit";
import { endSessions } from "@/lib/auth/core";
import { customerOrders } from "@/lib/orders/core";

/*
 * Customers as staff see them: accounts that are not staff, with what they bought. Spending is
 * counted in the base currency (ILS) from paid orders, less refunds; orders paid in another currency
 * count at the rate fixed when they were placed.
 */

export class CustomerRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CustomerRefused";
  }
}

export const CUSTOMER_PAGE = 30;

export const segments = {
  all: "Everyone",
  new: "Joined in the last 30 days",
  never: "No order yet",
  once: "One order",
  returning: "Two or more orders",
  lapsed: "No order for 6 months",
  newsletter: "Newsletter",
  suspended: "Suspended",
  deletion: "Asked to be deleted",
  deleted: "Deleted",
} as const;
export type Segment = keyof typeof segments;
export const isSegment = (value: string): value is Segment => value in segments;

const PAID = sql`o.paid_at IS NOT NULL AND o.status <> 'cancelled'`;
const paidOrders = sql`(SELECT count(*)::int FROM ${s.orders} o WHERE o.user_id = "users"."id" AND ${PAID})`;
const spent = sql`(SELECT coalesce(sum(o.base_total_minor), 0)::int FROM ${s.orders} o WHERE o.user_id = "users"."id" AND ${PAID})`;
const lastOrder = sql`(SELECT max(o.paid_at) FROM ${s.orders} o WHERE o.user_id = "users"."id" AND ${PAID})`;
const notStaff = sql`NOT EXISTS (SELECT 1 FROM ${s.adminUsers} a WHERE a.user_id = "users"."id")`;
const subscribed = sql`EXISTS (SELECT 1 FROM ${s.newsletterSubscriptions} n WHERE n.user_id = "users"."id" AND n.status = 'confirmed')`;

function segmentWhere(segment: Segment): SQL | undefined {
  switch (segment) {
    case "new":
      return sql`${s.users.createdAt} >= now() - interval '30 days'`;
    case "never":
      return sql`${paidOrders} = 0`;
    case "once":
      return sql`${paidOrders} = 1`;
    case "returning":
      return sql`${paidOrders} >= 2`;
    case "lapsed":
      return sql`${lastOrder} < now() - interval '180 days'`;
    case "newsletter":
      return subscribed;
    case "suspended":
      return eq(s.users.status, "suspended");
    case "deletion":
      return eq(s.users.status, "deletion_requested");
    case "deleted":
      return eq(s.users.status, "deleted");
    default:
      // Erased accounts hold nothing to look at: they are listed only under "Deleted".
      return sql`${s.users.status} <> 'deleted'`;
  }
}

export async function listCustomers(
  db: Database,
  filter: { q?: string; segment?: Segment; page?: number },
) {
  const conditions: SQL[] = [notStaff];
  const q = filter.q?.trim();
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conditions.push(
      or(
        ilike(s.users.email, like),
        ilike(s.users.name, like),
        ilike(s.customerProfiles.phone, like),
      )!,
    );
  }
  const segment = segmentWhere(filter.segment ?? "all");
  if (segment) conditions.push(segment);
  const where = and(...conditions);
  const [count] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.users)
    .leftJoin(s.customerProfiles, eq(s.customerProfiles.userId, s.users.id))
    .where(where);
  const total = count?.n ?? 0;
  const pages = Math.max(1, Math.ceil(total / CUSTOMER_PAGE));
  const page = Math.min(Math.max(1, filter.page ?? 1), pages);
  const rows = await db
    .select({
      id: s.users.id,
      email: s.users.email,
      name: s.users.name,
      status: s.users.status,
      emailVerified: s.users.emailVerified,
      locale: s.users.preferredLocale,
      createdAt: s.users.createdAt,
      orders: sql<number>`${paidOrders}`,
      spentMinor: sql<number>`${spent}`,
      lastOrderAt: sql<Date | null>`${lastOrder}`.mapWith((value) =>
        value ? new Date(value as string) : null,
      ),
      newsletter: sql<boolean>`${subscribed}`,
    })
    .from(s.users)
    .leftJoin(s.customerProfiles, eq(s.customerProfiles.userId, s.users.id))
    .where(where)
    .orderBy(desc(s.users.createdAt))
    .limit(CUSTOMER_PAGE)
    .offset((page - 1) * CUSTOMER_PAGE);
  return { rows, total, pages, page };
}

export async function loadCustomer(db: Database, userId: string) {
  const [user] = await db
    .select({
      id: s.users.id,
      email: s.users.email,
      name: s.users.name,
      status: s.users.status,
      deletionRequestedAt: s.users.deletionRequestedAt,
      emailVerified: s.users.emailVerified,
      locale: s.users.preferredLocale,
      currency: s.users.preferredCurrency,
      createdAt: s.users.createdAt,
      phone: s.customerProfiles.phone,
      staff: sql<boolean>`NOT ${notStaff}`,
      orders: sql<number>`${paidOrders}`,
      spentMinor: sql<number>`${spent}`,
    })
    .from(s.users)
    .leftJoin(s.customerProfiles, eq(s.customerProfiles.userId, s.users.id))
    .where(eq(s.users.id, userId));
  if (!user || user.staff) return null;
  const [orders, addresses, notes, sessions, newsletter, preferences] =
    await Promise.all([
      customerOrders(db, userId),
      db.select().from(s.addresses).where(eq(s.addresses.userId, userId)),
      db
        .select({
          id: s.customerNotes.id,
          body: s.customerNotes.body,
          createdAt: s.customerNotes.createdAt,
          author: s.adminUsers.displayName,
        })
        .from(s.customerNotes)
        .leftJoin(
          s.adminUsers,
          eq(s.adminUsers.userId, s.customerNotes.authorUserId),
        )
        .where(eq(s.customerNotes.userId, userId))
        .orderBy(desc(s.customerNotes.createdAt)),
      db
        .select({
          n: sql<number>`count(*)::int`,
          last: sql<string | null>`max(${s.userSessions.createdAt})`,
        })
        .from(s.userSessions)
        .where(
          and(
            eq(s.userSessions.userId, userId),
            sql`${s.userSessions.expiresAt} > now()`,
          ),
        ),
      db
        .select({
          status: s.newsletterSubscriptions.status,
          confirmedAt: s.newsletterSubscriptions.confirmedAt,
          unsubscribedAt: s.newsletterSubscriptions.unsubscribedAt,
        })
        .from(s.newsletterSubscriptions)
        .where(eq(s.newsletterSubscriptions.userId, userId)),
      db
        .select({
          channel: s.notificationPreferences.channel,
          purpose: s.notificationPreferences.purpose,
          isEnabled: s.notificationPreferences.isEnabled,
          consentAt: s.notificationPreferences.consentAt,
        })
        .from(s.notificationPreferences)
        .where(eq(s.notificationPreferences.userId, userId)),
    ]);
  return {
    user,
    orders,
    addresses,
    notes,
    sessions: sessions[0]?.n ?? 0,
    lastSignIn: sessions[0]?.last ? new Date(sessions[0].last) : null,
    newsletter: newsletter[0] ?? null,
    preferences,
  };
}

/** Suspends or reopens an account. Suspending signs the customer out everywhere at once. */
export async function setCustomerStatus(
  db: Database,
  userId: string,
  status: "active" | "suspended",
  reason: string,
  actorUserId: string,
): Promise<void> {
  const why = reason.trim().slice(0, 300);
  if (status === "suspended" && !why)
    throw new CustomerRefused(
      "Say why the account is suspended, for the record.",
    );
  const [user] = await db
    .select({ status: s.users.status, staff: sql<boolean>`NOT ${notStaff}` })
    .from(s.users)
    .where(eq(s.users.id, userId));
  if (!user || user.staff)
    throw new CustomerRefused("There is no such customer.");
  if (user.status === "deletion_requested" || user.status === "deleted")
    throw new CustomerRefused(
      "The customer asked for the account to be deleted; it cannot be changed.",
    );
  if (user.status === status)
    throw new CustomerRefused(
      status === "suspended"
        ? "The account is already suspended."
        : "The account is already open.",
    );
  await db
    .update(s.users)
    .set({ status, updatedAt: sql`now()` })
    .where(eq(s.users.id, userId));
  const ended = status === "suspended" ? await endSessions(db, userId) : 0;
  await auditStaff(db, {
    action: status === "suspended" ? "customer.suspended" : "customer.reopened",
    actorUserId,
    entityType: "user",
    entityId: userId,
    before: { status: user.status },
    after: {
      status,
      reason: why || undefined,
      sessionsEnded: ended || undefined,
    },
  });
}

export async function addCustomerNote(
  db: Database,
  userId: string,
  body: string,
  actorUserId: string,
): Promise<void> {
  const text = body.trim();
  if (!text) throw new CustomerRefused("Write the note first.");
  if (text.length > 2000)
    throw new CustomerRefused("Keep a note under 2000 characters.");
  const [user] = await db
    .select({ status: s.users.status })
    .from(s.users)
    .where(eq(s.users.id, userId));
  if (!user || user.status === "deleted")
    throw new CustomerRefused(
      "This customer's details are erased, so nothing more is kept about them.",
    );
  await db
    .insert(s.customerNotes)
    .values({ userId, authorUserId: actorUserId, body: text });
}
