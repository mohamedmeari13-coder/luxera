import { and, count, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { auditStaff } from "@/lib/audit";
import { endSessions } from "@/lib/auth/core";
import { unsubscribe } from "@/lib/messages/consent";

/*
 * Deleting a customer account, in two steps.
 *
 * 1. The customer asks (Your details): the account closes at once. They are signed out everywhere,
 *    offers stop on every channel, and nobody can sign in to it again.
 * 2. Staff complete it from the panel, once no order is still on its way: the personal details are
 *    erased. Orders, their tax documents and payments stay, as the tax authority requires, with only
 *    the details an invoice needs; the account row stays as an empty shell, because the activity log
 *    (which nobody can edit) still names its id.
 */

export class DeletionRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DeletionRefused";
  }
}

/** Orders that must arrive (or be cancelled) before the details can be erased. */
const ON_ITS_WAY = ["paid", "processing", "ready_to_ship", "shipped"] as const;

/** Step 1: the customer's own request. The caller has checked their password. */
export async function requestDeletion(
  db: Database,
  userId: string,
): Promise<void> {
  const changed = await db
    .update(s.users)
    .set({
      status: "deletion_requested",
      deletionRequestedAt: sql`now()`,
      updatedAt: sql`now()`,
    })
    .where(and(eq(s.users.id, userId), eq(s.users.status, "active")))
    .returning({ id: s.users.id });
  if (changed.length === 0)
    throw new DeletionRefused("This account is not open.");
  await unsubscribe(db, `u:${userId}`);
  await endSessions(db, userId);
}

/** The orders still on their way, which hold the erasing back. */
export async function ordersOnTheirWay(
  db: Database,
  userId: string,
): Promise<string[]> {
  const rows = await db
    .select({ number: s.orders.number })
    .from(s.orders)
    .where(
      and(eq(s.orders.userId, userId), inArray(s.orders.status, ON_ITS_WAY)),
    );
  return rows.map((row) => row.number);
}

/** How many accounts wait to be erased (for the panel's overview). */
export async function pendingDeletionCount(db: Database): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(s.users)
    .where(eq(s.users.status, "deletion_requested"));
  return row?.n ?? 0;
}

/** Step 2: erases the personal details. Staff only (the caller checks the permission). */
export async function completeDeletion(
  db: Database,
  userId: string,
  actorUserId: string,
): Promise<void> {
  const [user] = await db
    .select({ status: s.users.status, email: s.users.email })
    .from(s.users)
    .where(eq(s.users.id, userId));
  if (!user || user.status !== "deletion_requested")
    throw new DeletionRefused("This customer has not asked to be deleted.");
  const waiting = await ordersOnTheirWay(db, userId);
  if (waiting.length > 0)
    throw new DeletionRefused(
      `Wait until ${waiting.length === 1 ? "this order arrives" : "these orders arrive"}: ${waiting.join(", ")}. The customer still needs its messages.`,
    );
  const blank = `deleted-${userId}@deleted.invalid`;
  const email = user.email;
  await db.transaction(async (tx) => {
    await tx
      .update(s.users)
      .set({
        email: blank,
        emailVerified: false,
        name: "",
        image: null,
        status: "deleted",
        preferredLocale: null,
        preferredCurrency: null,
        twoFactorEnabled: false,
        updatedAt: sql`now()`,
      })
      .where(eq(s.users.id, userId));
    await tx
      .update(s.customerProfiles)
      .set({
        firstName: null,
        lastName: null,
        phone: null,
        phoneVerifiedAt: null,
        birthDate: null,
        staffNotes: null,
      })
      .where(eq(s.customerProfiles.userId, userId));
    await tx.delete(s.userSessions).where(eq(s.userSessions.userId, userId));
    await tx.delete(s.userAccounts).where(eq(s.userAccounts.userId, userId));
    await tx.delete(s.verifications).where(eq(s.verifications.value, userId));
    await tx.delete(s.twoFactors).where(eq(s.twoFactors.userId, userId));
    await tx.delete(s.addresses).where(eq(s.addresses.userId, userId));
    await tx.delete(s.wishlists).where(eq(s.wishlists.userId, userId));
    await tx.delete(s.customerNotes).where(eq(s.customerNotes.userId, userId));
    await tx.delete(s.phoneCodes).where(eq(s.phoneCodes.userId, userId));
    await tx
      .delete(s.notificationPreferences)
      .where(eq(s.notificationPreferences.userId, userId));
    await tx
      .delete(s.newsletterSubscriptions)
      .where(
        or(
          eq(s.newsletterSubscriptions.userId, userId),
          eq(s.newsletterSubscriptions.email, email),
        ),
      );
    await tx
      .delete(s.notifications)
      .where(
        or(
          eq(s.notifications.userId, userId),
          eq(s.notifications.recipient, email),
        ),
      );
    await tx.delete(s.reviews).where(eq(s.reviews.userId, userId));
    await tx
      .delete(s.contactMessages)
      .where(
        or(
          eq(s.contactMessages.userId, userId),
          eq(s.contactMessages.email, email),
        ),
      );
    // Bags are kept only for the orders that came from them, without who or where.
    await tx
      .update(s.carts)
      .set({
        userId: null,
        recoveryEmail: null,
        checkoutEmail: null,
        shippingAddress: null,
      })
      .where(eq(s.carts.userId, userId));
    await tx
      .update(s.couponRedemptions)
      .set({ email: blank })
      .where(
        or(
          eq(s.couponRedemptions.userId, userId),
          eq(s.couponRedemptions.email, email),
        ),
      );
  });
  await auditStaff(db, {
    action: "customer.deleted",
    actorUserId,
    entityType: "user",
    entityId: userId,
    before: { status: "deletion_requested" },
    after: { status: "deleted" },
  });
}

/** Accounts waiting to be erased, oldest request first (for the panel). */
export async function deletionRequests(db: Database) {
  return db
    .select({
      id: s.users.id,
      email: s.users.email,
      requestedAt: s.users.deletionRequestedAt,
    })
    .from(s.users)
    .where(
      and(
        eq(s.users.status, "deletion_requested"),
        isNotNull(s.users.deletionRequestedAt),
      ),
    )
    .orderBy(s.users.deletionRequestedAt);
}
