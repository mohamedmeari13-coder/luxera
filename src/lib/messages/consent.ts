import { and, eq, isNull, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import type { Locale } from "@/i18n/config";
import { signatureValid } from "@/lib/staff/secrets";
import type { Channel } from "./templates";

/*
 * Consent, the rules every marketing message passes, checked when it is queued and again when it
 * goes out (so withdrawing consent stops messages already waiting):
 * - Order and account messages need no consent; they go by email, and to the phone only when the
 *   customer asked for updates there on that order.
 * - Marketing by email: a signed-in customer who switched it on, or an address that confirmed a
 *   newsletter sign-up from the email it received (double opt-in).
 * - Marketing by SMS or WhatsApp: a signed-in customer who switched it on for a phone number they
 *   confirmed with a code.
 * Each yes records when, where and which consent wording; each no records when.
 */

/** Bump when the consent wording shown to customers changes. */
export const CONSENT_VERSION = "marketing-2026-12";

export class ConsentRefused extends Error {
  override name = "ConsentRefused";
}

async function preference(
  db: Database,
  userId: string,
  channel: Channel,
): Promise<boolean> {
  const [row] = await db
    .select({ isEnabled: s.notificationPreferences.isEnabled })
    .from(s.notificationPreferences)
    .where(
      and(
        eq(s.notificationPreferences.userId, userId),
        eq(s.notificationPreferences.channel, channel),
        eq(s.notificationPreferences.purpose, "marketing"),
      ),
    );
  return row?.isEnabled ?? false;
}

async function verifiedPhone(
  db: Database,
  userId: string,
): Promise<string | null> {
  const [profile] = await db
    .select({
      phone: s.customerProfiles.phone,
      verifiedAt: s.customerProfiles.phoneVerifiedAt,
    })
    .from(s.customerProfiles)
    .where(eq(s.customerProfiles.userId, userId));
  return profile?.phone && profile.verifiedAt ? profile.phone : null;
}

/** Whether this bag's reminder may still go to this address (checked again when it is sent). */
export async function bagReminderAllowed(
  db: Database,
  cartId: string | undefined,
  recipient: string,
): Promise<boolean> {
  if (!cartId) return false;
  const [cart] = await db
    .select({ status: s.carts.status, email: s.carts.recoveryEmail })
    .from(s.carts)
    .where(eq(s.carts.id, cartId));
  if (
    !cart ||
    cart.status !== "active" ||
    cart.email?.toLowerCase() !== recipient.toLowerCase()
  )
    return false;
  // Paid in the meantime (the bag closes a moment after payment): no reminder.
  const [paid] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.orders)
    .where(
      and(eq(s.orders.cartId, cartId), sql`${s.orders.paidAt} IS NOT NULL`),
    );
  return (paid?.n ?? 0) === 0;
}

/** Whether a marketing message may go to this recipient now. */
export async function marketingAllowed(
  db: Database,
  row: { userId: string | null; recipient: string; channel: string },
): Promise<boolean> {
  const channel = row.channel as Channel;
  if (channel === "email") {
    if (row.userId) {
      const [user] = await db
        .select({
          email: s.users.email,
          verified: s.users.emailVerified,
          status: s.users.status,
        })
        .from(s.users)
        .where(eq(s.users.id, row.userId));
      if (
        user &&
        user.email === row.recipient &&
        user.verified &&
        user.status === "active" &&
        (await preference(db, row.userId, "email"))
      )
        return true;
    }
    const [sub] = await db
      .select({ status: s.newsletterSubscriptions.status })
      .from(s.newsletterSubscriptions)
      .where(eq(s.newsletterSubscriptions.email, row.recipient));
    return sub?.status === "confirmed";
  }
  if (!row.userId) return false;
  return (
    (await preference(db, row.userId, channel)) &&
    (await verifiedPhone(db, row.userId)) === row.recipient
  );
}

export type Preferences = {
  email: { address: string; marketing: boolean; newsletter: string | null };
  phone: { number: string | null; verified: boolean };
  sms: boolean;
  whatsapp: boolean;
};

export async function preferencesOf(
  db: Database,
  userId: string,
): Promise<Preferences | null> {
  const [user] = await db
    .select({ email: s.users.email })
    .from(s.users)
    .where(eq(s.users.id, userId));
  if (!user) return null;
  const [rows, profile, [sub]] = await Promise.all([
    db
      .select()
      .from(s.notificationPreferences)
      .where(
        and(
          eq(s.notificationPreferences.userId, userId),
          eq(s.notificationPreferences.purpose, "marketing"),
        ),
      ),
    db
      .select({
        phone: s.customerProfiles.phone,
        verifiedAt: s.customerProfiles.phoneVerifiedAt,
      })
      .from(s.customerProfiles)
      .where(eq(s.customerProfiles.userId, userId)),
    db
      .select({ status: s.newsletterSubscriptions.status })
      .from(s.newsletterSubscriptions)
      .where(eq(s.newsletterSubscriptions.email, user.email)),
  ]);
  const on = (channel: Channel) =>
    rows.find((row) => row.channel === channel)?.isEnabled ?? false;
  const phone = profile[0]?.phone ?? null;
  const verified = Boolean(phone && profile[0]?.verifiedAt);
  return {
    email: {
      address: user.email,
      marketing: on("email") || sub?.status === "confirmed",
      newsletter: sub?.status ?? null,
    },
    phone: { number: phone, verified },
    sms: verified && on("sms"),
    whatsapp: verified && on("whatsapp"),
  };
}

/** Switches marketing on one channel on or off for a signed-in customer. */
export async function setMarketing(
  db: Database,
  input: {
    userId: string;
    channel: Channel;
    enabled: boolean;
    source: string;
  },
): Promise<void> {
  if (input.enabled && input.channel !== "email") {
    if (!(await verifiedPhone(db, input.userId)))
      throw new ConsentRefused(
        "Confirm your phone number first: we send it a code.",
      );
  }
  if (input.enabled && input.channel === "email") {
    const [user] = await db
      .select({ verified: s.users.emailVerified })
      .from(s.users)
      .where(eq(s.users.id, input.userId));
    if (!user?.verified)
      throw new ConsentRefused("Confirm your email address first.");
  }
  const now = new Date();
  await db
    .insert(s.notificationPreferences)
    .values({
      userId: input.userId,
      channel: input.channel,
      purpose: "marketing",
      isEnabled: input.enabled,
      consentAt: input.enabled ? now : null,
      consentSource: input.enabled ? input.source : null,
      consentTextVersion: input.enabled ? CONSENT_VERSION : null,
      withdrawnAt: input.enabled ? null : now,
    })
    .onConflictDoUpdate({
      target: [
        s.notificationPreferences.userId,
        s.notificationPreferences.channel,
        s.notificationPreferences.purpose,
      ],
      set: input.enabled
        ? {
            isEnabled: true,
            consentAt: now,
            consentSource: input.source,
            consentTextVersion: CONSENT_VERSION,
            withdrawnAt: null,
            updatedAt: now,
          }
        : { isEnabled: false, withdrawnAt: now, updatedAt: now },
    });
  // Saying no by email in the account also ends a newsletter sign-up for that address.
  if (!input.enabled && input.channel === "email") {
    const [user] = await db
      .select({ email: s.users.email })
      .from(s.users)
      .where(eq(s.users.id, input.userId));
    if (user) await endSubscription(db, user.email);
  }
}

async function endSubscription(db: Database, email: string) {
  await db
    .update(s.newsletterSubscriptions)
    .set({ status: "unsubscribed", unsubscribedAt: new Date() })
    .where(
      and(
        eq(s.newsletterSubscriptions.email, email),
        sql`${s.newsletterSubscriptions.status} <> 'unsubscribed'`,
      ),
    );
}

/* ----------------------------------------------------------------------------- newsletter -- */

/** A sign-up waits this long before another confirmation email may be sent. */
const RESEND_AFTER_MS = 10 * 60_000;
/** A confirmation link works this long. */
export const CONFIRM_DAYS = 7;

/**
 * Records a newsletter sign-up. The answer the visitor sees is the same whatever happens here, so
 * the form never tells anyone whether an address is subscribed.
 */
export async function subscribe(
  db: Database,
  input: {
    email: string;
    locale: Locale;
    source: string;
    userId?: string | null;
  },
): Promise<{ id: string; requestedAt: Date; sendConfirmation: boolean }> {
  const email = input.email.trim().toLowerCase();
  const [existing] = await db
    .select()
    .from(s.newsletterSubscriptions)
    .where(eq(s.newsletterSubscriptions.email, email));
  const now = new Date();
  if (existing?.status === "confirmed")
    return {
      id: existing.id,
      requestedAt: existing.requestedAt,
      sendConfirmation: false,
    };
  if (
    existing?.status === "pending" &&
    now.getTime() - existing.requestedAt.getTime() < RESEND_AFTER_MS
  )
    return {
      id: existing.id,
      requestedAt: existing.requestedAt,
      sendConfirmation: false,
    };
  if (existing) {
    const [row] = await db
      .update(s.newsletterSubscriptions)
      .set({
        status: "pending",
        locale: input.locale,
        source: input.source,
        consentTextVersion: CONSENT_VERSION,
        requestedAt: now,
        userId: existing.userId ?? input.userId ?? null,
      })
      .where(eq(s.newsletterSubscriptions.id, existing.id))
      .returning();
    return {
      id: row!.id,
      requestedAt: row!.requestedAt,
      sendConfirmation: true,
    };
  }
  const [row] = await db
    .insert(s.newsletterSubscriptions)
    .values({
      email,
      locale: input.locale,
      source: input.source,
      userId: input.userId ?? null,
      consentTextVersion: CONSENT_VERSION,
      requestedAt: now,
    })
    .returning();
  return { id: row!.id, requestedAt: row!.requestedAt, sendConfirmation: true };
}

export type ConfirmResult = "confirmed" | "already" | "expired" | "invalid";

export async function confirmSubscription(
  db: Database,
  id: string,
  signature: string | null,
  now = new Date(),
): Promise<ConfirmResult> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return "invalid";
  const [sub] = await db
    .select()
    .from(s.newsletterSubscriptions)
    .where(eq(s.newsletterSubscriptions.id, id));
  if (!sub) return "invalid";
  if (
    !signatureValid(
      "newsletter",
      `${sub.id}:${sub.requestedAt.getTime()}`,
      signature,
    )
  )
    return sub.status === "confirmed" ? "already" : "invalid";
  if (sub.status === "confirmed") return "already";
  if (sub.status !== "pending") return "invalid";
  if (now.getTime() - sub.requestedAt.getTime() > CONFIRM_DAYS * 86_400_000)
    return "expired";
  await db
    .update(s.newsletterSubscriptions)
    .set({ status: "confirmed", confirmedAt: now })
    .where(eq(s.newsletterSubscriptions.id, sub.id));
  return "confirmed";
}

/* ---------------------------------------------------------------------------- unsubscribe -- */

export function unsubscribeTargetValid(
  who: string | null,
  signature: string | null,
): who is string {
  return Boolean(
    who &&
    /^[usc]:[0-9a-f-]{36}$/i.test(who) &&
    signatureValid("unsubscribe", who, signature),
  );
}

/**
 * Stops every marketing message to one person, on every channel. Messages already waiting are
 * cancelled. Returns false for an unknown person.
 */
export async function unsubscribe(db: Database, who: string): Promise<boolean> {
  const [kind, id] = who.split(":") as ["u" | "s" | "c", string];
  // "c:" is one bag's reminder: only that stops.
  if (kind === "c") {
    const done = await db
      .update(s.carts)
      .set({ recoveryEmail: null })
      .where(eq(s.carts.id, id))
      .returning({ id: s.carts.id });
    await db
      .update(s.notifications)
      .set({
        status: "cancelled",
        lastError: "Stopped from the reminder before it was sent.",
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(s.notifications.template, "cartReminder"),
          eq(s.notifications.status, "queued"),
          sql`${s.notifications.payload}->'refs'->>'cartId' = ${id}`,
        ),
      );
    return done.length > 0;
  }
  let userId: string | null = null;
  let email: string | null = null;
  if (kind === "u") {
    const [user] = await db
      .select({ id: s.users.id, email: s.users.email })
      .from(s.users)
      .where(eq(s.users.id, id));
    if (!user) return false;
    userId = user.id;
    email = user.email;
  } else {
    const [sub] = await db
      .select()
      .from(s.newsletterSubscriptions)
      .where(eq(s.newsletterSubscriptions.id, id));
    if (!sub) return false;
    email = sub.email;
    const [user] = await db
      .select({ id: s.users.id })
      .from(s.users)
      .where(eq(s.users.email, sub.email));
    userId = user?.id ?? null;
  }
  const now = new Date();
  if (userId)
    await db
      .update(s.notificationPreferences)
      .set({ isEnabled: false, withdrawnAt: now, updatedAt: now })
      .where(
        and(
          eq(s.notificationPreferences.userId, userId),
          eq(s.notificationPreferences.purpose, "marketing"),
          eq(s.notificationPreferences.isEnabled, true),
        ),
      );
  if (email) await endSubscription(db, email);
  await db
    .update(s.notifications)
    .set({
      status: "cancelled",
      lastError: "Unsubscribed before it was sent.",
      updatedAt: now,
    })
    .where(
      and(
        eq(s.notifications.purpose, "marketing"),
        eq(s.notifications.status, "queued"),
        userId
          ? sql`(${s.notifications.userId} = ${userId} OR ${s.notifications.recipient} = ${email})`
          : eq(s.notifications.recipient, email!),
      ),
    );
  // A bag reminder is marketing too: forget the address it would go to.
  if (userId || email)
    await db
      .update(s.carts)
      .set({ recoveryEmail: null })
      .where(
        and(
          eq(s.carts.recoveryEmail, email!),
          isNull(s.carts.recoveryEmailSentAt),
        ),
      );
  return true;
}
