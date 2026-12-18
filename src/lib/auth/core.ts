import { and, eq, gt, like, ne, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import {
  customerProfiles,
  userAccounts,
  userSessions,
  users,
  verifications,
} from "@/db/schema";
import type { Locale } from "@/i18n/config";
import { newToken, sha256 } from "@/lib/security/tokens";
import {
  hashPassword,
  needsRehash,
  spendPasswordCheck,
  verifyPassword,
} from "./password";

/*
 * Customer accounts, independent of Next.js so they can be tested against a real database.
 * Secrets (session cookies, link tokens) are only ever stored as SHA-256 hashes.
 */

export const SESSION_DAYS = 30;
export const VERIFY_LINK_HOURS = 24;
export const RESET_LINK_MINUTES = 30;
const CREDENTIAL = "credential";

export type Customer = {
  id: string;
  email: string;
  name: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  emailVerified: boolean;
  preferredLocale: string | null;
};

export type RequestMeta = { ip: string | null; userAgent: string | null };

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

async function passwordRow(db: Database, userId: string) {
  const [row] = await db
    .select({ id: userAccounts.id, password: userAccounts.password })
    .from(userAccounts)
    .where(
      and(
        eq(userAccounts.userId, userId),
        eq(userAccounts.providerId, CREDENTIAL),
      ),
    );
  return row;
}

export async function setPassword(
  db: Database,
  userId: string,
  password: string,
): Promise<void> {
  const hash = await hashPassword(password);
  const existing = await passwordRow(db, userId);
  if (existing)
    await db
      .update(userAccounts)
      .set({ password: hash })
      .where(eq(userAccounts.id, existing.id));
  else
    await db.insert(userAccounts).values({
      userId,
      providerId: CREDENTIAL,
      accountId: userId,
      password: hash,
    });
}

export type Registration =
  /** A new account, waiting for its email to be confirmed. */
  | { kind: "created"; userId: string }
  /** An unconfirmed account for this email already existed: its details were replaced. */
  | { kind: "renewed"; userId: string }
  /** A confirmed account already uses this email. Nothing was changed. */
  | { kind: "exists"; userId: string };

/**
 * Starts an account. It cannot be used until the email is confirmed, so registering someone else's
 * address gains nothing, and the page answers the same whether the address was free or not.
 */
export async function register(
  db: Database,
  input: {
    email: string;
    password: string;
    firstName: string;
    lastName: string;
    locale: Locale;
  },
): Promise<Registration> {
  const email = normalizeEmail(input.email);
  const name = `${input.firstName} ${input.lastName}`.trim();
  const hash = await hashPassword(input.password);
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: users.id, verified: users.emailVerified })
      .from(users)
      .where(eq(users.email, email));
    if (existing?.verified)
      return { kind: "exists", userId: existing.id } as const;
    const userId =
      existing?.id ??
      (
        await tx
          .insert(users)
          .values({ email, name, preferredLocale: input.locale })
          .returning({ id: users.id })
      )[0]!.id;
    if (existing)
      await tx
        .update(users)
        .set({ name, preferredLocale: input.locale })
        .where(eq(users.id, userId));
    await tx
      .insert(customerProfiles)
      .values({ userId, firstName: input.firstName, lastName: input.lastName })
      .onConflictDoUpdate({
        target: customerProfiles.userId,
        set: { firstName: input.firstName, lastName: input.lastName },
      });
    const [account] = await tx
      .select({ id: userAccounts.id })
      .from(userAccounts)
      .where(
        and(
          eq(userAccounts.userId, userId),
          eq(userAccounts.providerId, CREDENTIAL),
        ),
      );
    if (account)
      await tx
        .update(userAccounts)
        .set({ password: hash })
        .where(eq(userAccounts.id, account.id));
    else
      await tx.insert(userAccounts).values({
        userId,
        providerId: CREDENTIAL,
        accountId: userId,
        password: hash,
      });
    return existing
      ? ({ kind: "renewed", userId } as const)
      : ({ kind: "created", userId } as const);
  });
}

export type SignInResult =
  | { kind: "ok"; userId: string }
  | { kind: "unconfirmed"; userId: string }
  | { kind: "wrong" };

/**
 * Checks an email and password. Unknown email, wrong password and a closed account all answer
 * "wrong", in the same time. The right password on an unconfirmed account says so (only someone who
 * knows the password learns the account exists).
 */
export async function checkPassword(
  db: Database,
  emailInput: string,
  password: string,
): Promise<SignInResult> {
  const email = normalizeEmail(emailInput);
  const [user] = await db
    .select({
      id: users.id,
      status: users.status,
      verified: users.emailVerified,
      hash: userAccounts.password,
    })
    .from(users)
    .leftJoin(
      userAccounts,
      and(
        eq(userAccounts.userId, users.id),
        eq(userAccounts.providerId, CREDENTIAL),
      ),
    )
    .where(eq(users.email, email));
  if (!user?.hash) {
    await spendPasswordCheck(password);
    return { kind: "wrong" };
  }
  const matches = await verifyPassword(password, user.hash);
  if (!matches || user.status !== "active") return { kind: "wrong" };
  if (needsRehash(user.hash)) await setPassword(db, user.id, password);
  return user.verified
    ? { kind: "ok", userId: user.id }
    : { kind: "unconfirmed", userId: user.id };
}

export async function passwordMatches(
  db: Database,
  userId: string,
  password: string,
): Promise<boolean> {
  const row = await passwordRow(db, userId);
  if (!row?.password) {
    await spendPasswordCheck(password);
    return false;
  }
  return verifyPassword(password, row.password);
}

// ---------- One-time links ----------

/** "signin_step": the password was right and the sign-in waits for the authenticator code. */
export type LinkPurpose = "verify" | "reset" | "staff_invite" | "signin_step";

/** Issues a link token for this purpose. Any earlier unused link of the same purpose stops working. */
export async function issueLinkToken(
  db: Database,
  purpose: LinkPurpose,
  userId: string,
  minutes: number,
): Promise<string> {
  const token = newToken();
  await db.transaction(async (tx) => {
    await tx
      .delete(verifications)
      .where(
        and(
          eq(verifications.value, userId),
          like(verifications.identifier, `${purpose}:%`),
        ),
      );
    await tx.insert(verifications).values({
      identifier: `${purpose}:${sha256(token)}`,
      value: userId,
      expiresAt: sql`now() + make_interval(mins => ${minutes})`,
    });
  });
  return token;
}

/** Uses up a link token. Returns whose it was, or null when it is unknown, used or expired. */
export async function consumeLinkToken(
  db: Database,
  purpose: LinkPurpose,
  token: string,
): Promise<string | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const [row] = await db
    .delete(verifications)
    .where(eq(verifications.identifier, `${purpose}:${sha256(token)}`))
    .returning({
      userId: verifications.value,
      expiresAt: verifications.expiresAt,
    });
  if (!row || row.expiresAt.getTime() <= Date.now()) return null;
  return row.userId;
}

/** Whose link token this is, if it is still good, without using it (to show the form it leads to). */
export async function linkTokenOwner(
  db: Database,
  purpose: LinkPurpose,
  token: string,
): Promise<string | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const [row] = await db
    .select({ userId: verifications.value })
    .from(verifications)
    .where(
      and(
        eq(verifications.identifier, `${purpose}:${sha256(token)}`),
        gt(verifications.expiresAt, sql`now()`),
      ),
    );
  return row?.userId ?? null;
}

export async function linkTokenIsValid(
  db: Database,
  purpose: LinkPurpose,
  token: string,
): Promise<boolean> {
  return (await linkTokenOwner(db, purpose, token)) !== null;
}

export async function markEmailConfirmed(
  db: Database,
  userId: string,
): Promise<void> {
  await db
    .update(users)
    .set({ emailVerified: true })
    .where(eq(users.id, userId));
}

// ---------- Sessions ----------

export async function createSession(
  db: Database,
  userId: string,
  meta: RequestMeta,
): Promise<string> {
  const token = newToken();
  await db.insert(userSessions).values({
    userId,
    token: sha256(token),
    expiresAt: sql`now() + make_interval(days => ${SESSION_DAYS})`,
    ipAddress: meta.ip,
    userAgent: meta.userAgent?.slice(0, 300) ?? null,
  });
  return token;
}

export async function sessionCustomer(
  db: Database,
  token: string,
): Promise<{ sessionId: string; customer: Customer } | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const [row] = await db
    .select({
      sessionId: userSessions.id,
      id: users.id,
      email: users.email,
      name: users.name,
      emailVerified: users.emailVerified,
      preferredLocale: users.preferredLocale,
      firstName: customerProfiles.firstName,
      lastName: customerProfiles.lastName,
      phone: customerProfiles.phone,
    })
    .from(userSessions)
    .innerJoin(users, eq(users.id, userSessions.userId))
    .leftJoin(customerProfiles, eq(customerProfiles.userId, users.id))
    .where(
      and(
        eq(userSessions.token, sha256(token)),
        gt(userSessions.expiresAt, sql`now()`),
        eq(users.status, "active"),
      ),
    );
  if (!row) return null;
  const { sessionId, firstName, lastName, ...user } = row;
  return {
    sessionId,
    customer: { ...user, firstName: firstName ?? "", lastName: lastName ?? "" },
  };
}

export async function endSession(db: Database, token: string): Promise<void> {
  await db.delete(userSessions).where(eq(userSessions.token, sha256(token)));
}

/** Signs the customer out everywhere, or everywhere but the session given. */
export async function endSessions(
  db: Database,
  userId: string,
  keepSessionId?: string,
): Promise<number> {
  const rows = await db
    .delete(userSessions)
    .where(
      keepSessionId
        ? and(
            eq(userSessions.userId, userId),
            ne(userSessions.id, keepSessionId),
          )
        : eq(userSessions.userId, userId),
    )
    .returning({ id: userSessions.id });
  return rows.length;
}

export async function countSessions(
  db: Database,
  userId: string,
): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(userSessions)
    .where(
      and(
        eq(userSessions.userId, userId),
        gt(userSessions.expiresAt, sql`now()`),
      ),
    );
  return row?.n ?? 0;
}
