import { randomInt } from "node:crypto";
import { and, asc, eq, gt, inArray, lt, ne, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { auditStaff } from "@/lib/audit";
import {
  checkPassword,
  consumeLinkToken,
  issueLinkToken,
  linkTokenOwner,
  markEmailConfirmed,
  normalizeEmail,
  setPassword,
  type RequestMeta,
} from "@/lib/auth/core";
import { passwordLeaked } from "@/lib/auth/breached";
import { passwordProblem } from "@/lib/auth/password";
import { permissionList, type PermissionCode } from "@/lib/auth/permissions";
import {
  clearLimit,
  countAttempt,
  isOverLimit,
} from "@/lib/security/rate-limit";
import { newToken, sha256 } from "@/lib/security/tokens";
import { decryptSecret, encryptSecret } from "./secrets";
import {
  newBackupCodes,
  newTotpSecret,
  normalizeBackupCode,
  otpauthUri,
  TOTP_PURPOSE,
  verifyTotp,
} from "./totp";

/*
 * Staff accounts, independent of Next.js so they can be tested against a real database.
 *
 * Signing in takes two steps: the password opens a "second_step" session that lives 10 minutes and
 * can do nothing but answer the authenticator code; the code replaces it with a new, active session
 * (12 hours at most, 2 hours without use). Staff who have not set up an authenticator app do so at
 * that point; there is no way into the admin panel without one.
 */

export const SESSION_HOURS = 12;
export const IDLE_MINUTES = 120;
export const SECOND_STEP_MINUTES = 10;
export const INVITE_HOURS = 72;
const SECOND_STEP_TRIES = 5;
const EMAIL_FAILURES = 6;
const IP_ATTEMPTS = 30;
const WINDOW_SECONDS = 15 * 60;

export class StaffRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StaffRefused";
  }
}

export type StaffMember = {
  id: string;
  email: string;
  displayName: string;
  permissions: ReadonlySet<PermissionCode>;
};

export function can(member: StaffMember, code: PermissionCode): boolean {
  return member.permissions.has(code);
}

// ---------------------------------------------------------------- permissions

export async function permissionsOf(
  db: Database,
  userId: string,
): Promise<Set<PermissionCode>> {
  const rows = await db
    .selectDistinct({ code: s.rolePermissions.permissionCode })
    .from(s.adminUserRoles)
    .innerJoin(
      s.rolePermissions,
      eq(s.rolePermissions.roleId, s.adminUserRoles.roleId),
    )
    .where(eq(s.adminUserRoles.userId, userId));
  const known = new Set<string>(permissionList.map((p) => p.code));
  return new Set(
    rows
      .map((row) => row.code)
      .filter((code): code is PermissionCode => known.has(code)),
  );
}

/** Active staff whose roles let them manage staff, other than `except`. */
async function managersBesides(
  db: Database,
  except: string | null,
): Promise<number> {
  const [row] = await db
    .select({
      n: sql<number>`count(DISTINCT ${s.adminUsers.userId})::int`,
    })
    .from(s.adminUsers)
    .innerJoin(s.users, eq(s.users.id, s.adminUsers.userId))
    .innerJoin(
      s.adminUserRoles,
      eq(s.adminUserRoles.userId, s.adminUsers.userId),
    )
    .innerJoin(
      s.rolePermissions,
      eq(s.rolePermissions.roleId, s.adminUserRoles.roleId),
    )
    .where(
      and(
        eq(s.adminUsers.isActive, true),
        eq(s.users.status, "active"),
        eq(s.rolePermissions.permissionCode, "staff.manage"),
        except ? ne(s.adminUsers.userId, except) : undefined,
      ),
    );
  return row?.n ?? 0;
}

// ---------------------------------------------------------------- sign-in

async function recordAttempt(
  db: Database,
  entry: {
    userId: string | null;
    email: string;
    succeeded: boolean;
    reason?: string;
    secondStep?: boolean;
    meta: RequestMeta;
  },
) {
  await db.insert(s.adminLoginHistory).values({
    userId: entry.userId,
    email: entry.email.slice(0, 254),
    succeeded: entry.succeeded,
    failureReason: entry.reason ?? null,
    secondStepUsed: entry.secondStep ?? false,
    ipAddress: entry.meta.ip,
    userAgent: entry.meta.userAgent?.slice(0, 300) ?? null,
  });
}

async function staffRow(db: Database, userId: string) {
  const [row] = await db
    .select({
      id: s.users.id,
      email: s.users.email,
      status: s.users.status,
      displayName: s.adminUsers.displayName,
      isActive: s.adminUsers.isActive,
    })
    .from(s.adminUsers)
    .innerJoin(s.users, eq(s.users.id, s.adminUsers.userId))
    .where(eq(s.adminUsers.userId, userId));
  return row && row.isActive && row.status === "active" ? row : null;
}

export type StaffSignIn =
  | { kind: "second_step"; token: string; enrolled: boolean }
  | { kind: "wrong" }
  | { kind: "locked"; retryAfterSeconds: number };

/** Step one: email and password. Answers "wrong" alike for an unknown email, a wrong password or a customer. */
export async function startStaffSignIn(
  db: Database,
  emailInput: string,
  password: string,
  meta: RequestMeta,
): Promise<StaffSignIn> {
  const email = normalizeEmail(emailInput);
  const emailKey = `staff-signin:email:${sha256(email)}`;
  const ipKey = `staff-signin:ip:${sha256(meta.ip ?? "unknown")}`;
  const byIp = await countAttempt(db, ipKey, IP_ATTEMPTS, WINDOW_SECONDS);
  const byEmail = await isOverLimit(db, emailKey, EMAIL_FAILURES);
  if (!byIp.allowed || !byEmail.allowed) {
    await recordAttempt(db, {
      userId: null,
      email,
      succeeded: false,
      reason: "locked",
      meta,
    });
    return {
      kind: "locked",
      retryAfterSeconds: Math.max(
        byIp.allowed ? 0 : byIp.retryAfterSeconds,
        byEmail.allowed ? 0 : byEmail.retryAfterSeconds,
      ),
    };
  }
  const checked = await checkPassword(db, email, password);
  const userId = checked.kind === "wrong" ? null : checked.userId;
  const staff = userId ? await staffRow(db, userId) : null;
  if (!staff) {
    await countAttempt(db, emailKey, EMAIL_FAILURES, WINDOW_SECONDS);
    await recordAttempt(db, {
      userId,
      email,
      succeeded: false,
      reason: userId ? "not_staff" : "wrong_password",
      meta,
    });
    return { kind: "wrong" };
  }
  const token = newToken();
  await db.insert(s.adminSessions).values({
    userId: staff.id,
    tokenHash: sha256(token),
    stage: "second_step",
    expiresAt: sql`now() + make_interval(mins => ${SECOND_STEP_MINUTES})`,
    ipAddress: meta.ip,
    userAgent: meta.userAgent?.slice(0, 300) ?? null,
  });
  return {
    kind: "second_step",
    token,
    enrolled: (await confirmedFactor(db, staff.id)) !== null,
  };
}

async function confirmedFactor(db: Database, userId: string) {
  const [row] = await db
    .select()
    .from(s.twoFactors)
    .where(eq(s.twoFactors.userId, userId));
  return row?.confirmedAt ? row : null;
}

async function pendingSession(db: Database, token: string) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const [row] = await db
    .select()
    .from(s.adminSessions)
    .where(
      and(
        eq(s.adminSessions.tokenHash, sha256(token)),
        eq(s.adminSessions.stage, "second_step"),
        gt(s.adminSessions.expiresAt, sql`now()`),
      ),
    );
  if (!row) return null;
  const staff = await staffRow(db, row.userId);
  return staff ? { session: row, staff } : null;
}

/** For the second-step page: who is signing in and whether they still have to set up the app. */
export async function secondStepState(
  db: Database,
  token: string,
  issuer: string,
): Promise<
  | null
  | { email: string; enrolled: true }
  | { email: string; enrolled: false; secret: string; uri: string }
> {
  const pending = await pendingSession(db, token);
  if (!pending) return null;
  const { staff } = pending;
  const [factor] = await db
    .select()
    .from(s.twoFactors)
    .where(eq(s.twoFactors.userId, staff.id));
  if (factor?.confirmedAt) return { email: staff.email, enrolled: true };
  let secret = factor ? decryptSecret(TOTP_PURPOSE, factor.secret) : null;
  if (!secret) {
    secret = newTotpSecret();
    await db
      .insert(s.twoFactors)
      .values({
        userId: staff.id,
        secret: encryptSecret(TOTP_PURPOSE, secret),
        backupCodes: "[]",
      })
      .onConflictDoUpdate({
        target: s.twoFactors.userId,
        set: {
          secret: encryptSecret(TOTP_PURPOSE, secret),
          backupCodes: "[]",
          confirmedAt: null,
          lastUsedStep: null,
        },
      });
  }
  return {
    email: staff.email,
    enrolled: false,
    secret,
    uri: otpauthUri(issuer, staff.email, secret),
  };
}

export type SecondStep =
  | { kind: "ok"; token: string; justEnrolled: boolean }
  | { kind: "wrong"; triesLeft: number }
  | { kind: "expired" };

/**
 * Step two: the authenticator code (or, once set up, a backup code). The waiting session is
 * replaced by a new token, so a token seen before the second step is worth nothing after it.
 */
export async function completeSecondStep(
  db: Database,
  token: string,
  input: string,
  meta: RequestMeta,
  now = Date.now(),
): Promise<SecondStep> {
  const pending = await pendingSession(db, token);
  if (!pending) return { kind: "expired" };
  const { session, staff } = pending;
  const tries = await countAttempt(
    db,
    `staff-2fa:${session.id}`,
    SECOND_STEP_TRIES,
    SECOND_STEP_MINUTES * 60,
  );
  if (!tries.allowed) {
    await db.delete(s.adminSessions).where(eq(s.adminSessions.id, session.id));
    await recordAttempt(db, {
      userId: staff.id,
      email: staff.email,
      succeeded: false,
      reason: "second_step_tries",
      meta,
    });
    return { kind: "expired" };
  }
  const [factor] = await db
    .select()
    .from(s.twoFactors)
    .where(eq(s.twoFactors.userId, staff.id));
  const secret = factor ? decryptSecret(TOTP_PURPOSE, factor.secret) : null;
  if (!factor || !secret) return { kind: "expired" };

  let accepted = false;
  const justEnrolled = !factor.confirmedAt;
  const step = verifyTotp(secret, input, now, factor.lastUsedStep);
  if (step !== null) {
    accepted = true;
    if (!factor.confirmedAt) {
      await db
        .update(s.twoFactors)
        .set({ confirmedAt: sql`now()`, lastUsedStep: step })
        .where(eq(s.twoFactors.id, factor.id));
      await db
        .update(s.users)
        .set({ twoFactorEnabled: true })
        .where(eq(s.users.id, staff.id));
    } else {
      await db
        .update(s.twoFactors)
        .set({ lastUsedStep: step })
        .where(eq(s.twoFactors.id, factor.id));
    }
  } else if (factor.confirmedAt) {
    const backup = normalizeBackupCode(input);
    const hashes = JSON.parse(factor.backupCodes) as string[];
    if (backup && hashes.includes(sha256(backup))) {
      const left = hashes.filter((hash) => hash !== sha256(backup));
      // Only one sign-in can use a code: the update succeeds once.
      const used = await db
        .update(s.twoFactors)
        .set({ backupCodes: JSON.stringify(left) })
        .where(
          and(
            eq(s.twoFactors.id, factor.id),
            eq(s.twoFactors.backupCodes, factor.backupCodes),
          ),
        )
        .returning({ id: s.twoFactors.id });
      accepted = used.length > 0;
    }
  }

  if (!accepted) {
    await recordAttempt(db, {
      userId: staff.id,
      email: staff.email,
      succeeded: false,
      reason: "wrong_code",
      meta,
    });
    return {
      kind: "wrong",
      triesLeft: Math.max(
        0,
        SECOND_STEP_TRIES - (await triesUsed(db, session.id)),
      ),
    };
  }

  const fresh = newToken();
  await db.transaction(async (tx) => {
    await tx.delete(s.adminSessions).where(eq(s.adminSessions.id, session.id));
    await tx.insert(s.adminSessions).values({
      userId: staff.id,
      tokenHash: sha256(fresh),
      stage: "active",
      expiresAt: sql`now() + make_interval(hours => ${SESSION_HOURS})`,
      ipAddress: meta.ip,
      userAgent: meta.userAgent?.slice(0, 300) ?? null,
    });
    await tx
      .update(s.adminUsers)
      .set({ lastLoginAt: sql`now()` })
      .where(eq(s.adminUsers.userId, staff.id));
  });
  await clearLimit(db, `staff-signin:email:${sha256(staff.email)}`);
  await clearLimit(db, `staff-2fa:${session.id}`);
  await recordAttempt(db, {
    userId: staff.id,
    email: staff.email,
    succeeded: true,
    secondStep: true,
    meta,
  });
  return { kind: "ok", token: fresh, justEnrolled };
}

/** How many unused backup codes someone has, and whether their app was set up in the last 15 minutes. */
export async function backupCodeState(
  db: Database,
  userId: string,
): Promise<{ left: number; freshlyEnrolled: boolean } | null> {
  const factor = await confirmedFactor(db, userId);
  if (!factor) return null;
  return {
    left: (JSON.parse(factor.backupCodes) as string[]).length,
    freshlyEnrolled:
      Date.now() - factor.confirmedAt!.getTime() < 15 * 60 * 1000,
  };
}

/**
 * Ten new backup codes; any older ones stop working. Needs a current authenticator code, except
 * straight after setting up the app when no codes were made yet (the code was just given).
 */
export async function createBackupCodes(
  db: Database,
  userId: string,
  code: string | null,
  now = Date.now(),
): Promise<string[] | null> {
  const factor = await confirmedFactor(db, userId);
  if (!factor) return null;
  const firstTime =
    factor.backupCodes === "[]" &&
    now - factor.confirmedAt!.getTime() < 15 * 60 * 1000;
  let step: number | null = null;
  if (!firstTime) {
    const secret = decryptSecret(TOTP_PURPOSE, factor.secret);
    step = secret
      ? verifyTotp(secret, code ?? "", now, factor.lastUsedStep)
      : null;
    if (step === null) return null;
  }
  const codes = newBackupCodes();
  await db
    .update(s.twoFactors)
    .set({
      backupCodes: JSON.stringify(codes.map((value) => sha256(value))),
      ...(step !== null ? { lastUsedStep: step } : {}),
    })
    .where(eq(s.twoFactors.id, factor.id));
  await auditStaff(db, {
    action: "staff.backup_codes_created",
    actorUserId: userId,
    entityType: "user",
    entityId: userId,
  });
  return codes;
}

async function triesUsed(db: Database, sessionId: string): Promise<number> {
  const [row] = await db
    .select({ count: s.rateLimits.count })
    .from(s.rateLimits)
    .where(eq(s.rateLimits.key, `staff-2fa:${sessionId}`));
  return row?.count ?? 0;
}

/** The signed-in staff member for this token, or null. Keeps the session alive while it is used. */
export async function staffSession(
  db: Database,
  token: string,
): Promise<{ sessionId: string; member: StaffMember } | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const [row] = await db
    .select({
      sessionId: s.adminSessions.id,
      userId: s.adminSessions.userId,
      lastSeenAt: s.adminSessions.lastSeenAt,
    })
    .from(s.adminSessions)
    .where(
      and(
        eq(s.adminSessions.tokenHash, sha256(token)),
        eq(s.adminSessions.stage, "active"),
        gt(s.adminSessions.expiresAt, sql`now()`),
        gt(
          s.adminSessions.lastSeenAt,
          sql`now() - make_interval(mins => ${IDLE_MINUTES})`,
        ),
      ),
    );
  if (!row) return null;
  const staff = await staffRow(db, row.userId);
  if (!staff) return null;
  if (Date.now() - row.lastSeenAt.getTime() > 60_000)
    await db
      .update(s.adminSessions)
      .set({ lastSeenAt: sql`now()` })
      .where(eq(s.adminSessions.id, row.sessionId));
  return {
    sessionId: row.sessionId,
    member: {
      id: staff.id,
      email: staff.email,
      displayName: staff.displayName,
      permissions: await permissionsOf(db, staff.id),
    },
  };
}

export async function endStaffSession(
  db: Database,
  token: string,
): Promise<void> {
  await db
    .delete(s.adminSessions)
    .where(eq(s.adminSessions.tokenHash, sha256(token)));
}

export async function endStaffSessions(
  db: Database,
  userId: string,
): Promise<void> {
  await db.delete(s.adminSessions).where(eq(s.adminSessions.userId, userId));
}

/** Old sessions are only clutter: expired ones can never be used again. */
export async function purgeStaffSessions(db: Database): Promise<number> {
  const removed = await db
    .delete(s.adminSessions)
    .where(lt(s.adminSessions.expiresAt, sql`now()`))
    .returning({ id: s.adminSessions.id });
  return removed.length;
}

// ---------------------------------------------------------------- staff and invitations

export type StaffListing = {
  id: string;
  email: string;
  displayName: string;
  isActive: boolean;
  authenticator: boolean;
  lastLoginAt: Date | null;
  roles: Array<{ id: string; name: string }>;
};

export async function listStaff(db: Database): Promise<StaffListing[]> {
  const people = await db
    .select({
      id: s.adminUsers.userId,
      email: s.users.email,
      displayName: s.adminUsers.displayName,
      isActive: s.adminUsers.isActive,
      status: s.users.status,
      lastLoginAt: s.adminUsers.lastLoginAt,
      confirmedAt: s.twoFactors.confirmedAt,
    })
    .from(s.adminUsers)
    .innerJoin(s.users, eq(s.users.id, s.adminUsers.userId))
    .leftJoin(s.twoFactors, eq(s.twoFactors.userId, s.adminUsers.userId))
    .orderBy(asc(s.adminUsers.displayName));
  const roles = await db
    .select({
      userId: s.adminUserRoles.userId,
      id: s.roles.id,
      name: s.roles.name,
    })
    .from(s.adminUserRoles)
    .innerJoin(s.roles, eq(s.roles.id, s.adminUserRoles.roleId));
  return people.map((person) => ({
    id: person.id,
    email: person.email,
    displayName: person.displayName,
    isActive: person.isActive && person.status === "active",
    authenticator: person.confirmedAt !== null,
    lastLoginAt: person.lastLoginAt,
    roles: roles
      .filter((role) => role.userId === person.id)
      .map(({ id, name }) => ({ id, name })),
  }));
}

/**
 * Adds a staff member and returns the one-time link (valid 72 hours) with which they set their
 * password, then their authenticator app. Someone who already has a customer account keeps their
 * password and only confirms the invitation.
 */
export async function inviteStaff(
  db: Database,
  input: {
    email: string;
    displayName: string;
    roleIds: string[];
    actorUserId: string | null;
    meta?: RequestMeta;
  },
): Promise<{ userId: string; token: string }> {
  const email = normalizeEmail(input.email);
  if (!/^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(email))
    throw new StaffRefused("Enter a valid email address.");
  const displayName = input.displayName.trim().slice(0, 80);
  if (!displayName) throw new StaffRefused("Enter the person's name.");
  if (input.roleIds.length === 0)
    throw new StaffRefused("Give the person at least one role.");
  const userId = await db.transaction(async (tx) => {
    const known = await tx
      .select({ id: s.roles.id })
      .from(s.roles)
      .where(inArray(s.roles.id, input.roleIds));
    if (known.length !== input.roleIds.length)
      throw new StaffRefused("One of the roles no longer exists.");
    let [user] = await tx
      .select({ id: s.users.id })
      .from(s.users)
      .where(eq(s.users.email, email));
    if (user) {
      const [already] = await tx
        .select({ id: s.adminUsers.userId })
        .from(s.adminUsers)
        .where(eq(s.adminUsers.userId, user.id));
      if (already)
        throw new StaffRefused("This person is already on the staff.");
    } else {
      [user] = await tx
        .insert(s.users)
        .values({ email, name: displayName })
        .returning({ id: s.users.id });
    }
    await tx.insert(s.adminUsers).values({
      userId: user!.id,
      displayName,
      createdByUserId: input.actorUserId,
    });
    await tx.insert(s.adminUserRoles).values(
      input.roleIds.map((roleId) => ({
        userId: user!.id,
        roleId,
        grantedByUserId: input.actorUserId,
      })),
    );
    return user!.id;
  });
  const token = await issueLinkToken(
    db,
    "staff_invite",
    userId,
    INVITE_HOURS * 60,
  );
  if (input.actorUserId)
    await auditStaff(db, {
      action: "staff.invited",
      actorUserId: input.actorUserId,
      entityType: "user",
      entityId: userId,
      after: { email, displayName, roleIds: input.roleIds },
      meta: input.meta,
    });
  return { userId, token };
}

/** A new invitation link for someone who has not used theirs; the old link stops working. */
export async function reissueInvite(
  db: Database,
  userId: string,
  actorUserId: string,
): Promise<string> {
  const staff = await staffRow(db, userId);
  if (!staff) throw new StaffRefused("This person is not active staff.");
  const token = await issueLinkToken(
    db,
    "staff_invite",
    userId,
    INVITE_HOURS * 60,
  );
  await auditStaff(db, {
    action: "staff.invite_reissued",
    actorUserId,
    entityType: "user",
    entityId: userId,
  });
  return token;
}

async function hasPassword(db: Database, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ password: s.userAccounts.password })
    .from(s.userAccounts)
    .where(
      and(
        eq(s.userAccounts.userId, userId),
        eq(s.userAccounts.providerId, "credential"),
      ),
    );
  return Boolean(row?.password);
}

export async function inviteDetails(
  db: Database,
  token: string,
): Promise<{
  email: string;
  displayName: string;
  needsPassword: boolean;
} | null> {
  const userId = await linkTokenOwner(db, "staff_invite", token);
  if (!userId) return null;
  const staff = await staffRow(db, userId);
  if (!staff) return null;
  return {
    email: staff.email,
    displayName: staff.displayName,
    needsPassword: !(await hasPassword(db, userId)),
  };
}

/** Staff passwords are longer than customers': at least 12 characters, and not a common one. */
export const STAFF_PASSWORD_MIN = 12;

export function staffPasswordProblem(
  password: string,
  email: string,
): string | null {
  if ([...password].length < STAFF_PASSWORD_MIN)
    return `Use at least ${STAFF_PASSWORD_MIN} characters.`;
  switch (passwordProblem(password, email)) {
    case "tooLong":
      return "Use at most 128 characters.";
    case "common":
      return "This password is too common; choose another.";
    case "containsEmail":
      return "Leave your email address out of the password.";
    default:
      return null;
  }
}

export type InviteAccepted =
  | { kind: "ok"; email: string }
  | { kind: "password"; problem: string }
  | { kind: "invalid" };

export async function acceptInvite(
  db: Database,
  token: string,
  password: string,
): Promise<InviteAccepted> {
  const details = await inviteDetails(db, token);
  if (!details) return { kind: "invalid" };
  if (details.needsPassword) {
    const problem = staffPasswordProblem(password, details.email);
    if (problem) return { kind: "password", problem };
    if (await passwordLeaked(password))
      return {
        kind: "password",
        problem:
          "This password has appeared in a data leak on another website. Choose a different one.",
      };
  }
  const userId = await consumeLinkToken(db, "staff_invite", token);
  if (!userId) return { kind: "invalid" };
  if (details.needsPassword) await setPassword(db, userId, password);
  await markEmailConfirmed(db, userId);
  return { kind: "ok", email: details.email };
}

export async function setStaffRoles(
  db: Database,
  userId: string,
  roleIds: string[],
  actorUserId: string,
  meta?: RequestMeta,
): Promise<void> {
  if (roleIds.length === 0)
    throw new StaffRefused("Give the person at least one role.");
  const before = (await listStaff(db)).find((person) => person.id === userId);
  if (!before) throw new StaffRefused("This person is not on the staff.");
  await db.transaction(async (tx) => {
    await tx
      .delete(s.adminUserRoles)
      .where(eq(s.adminUserRoles.userId, userId));
    await tx.insert(s.adminUserRoles).values(
      roleIds.map((roleId) => ({
        userId,
        roleId,
        grantedByUserId: actorUserId,
      })),
    );
    if ((await managersBesides(tx, null)) === 0)
      throw new StaffRefused(
        "Someone must always be able to manage staff: keep that permission with at least one active person.",
      );
  });
  await auditStaff(db, {
    action: "staff.roles_changed",
    actorUserId,
    entityType: "user",
    entityId: userId,
    before: { roles: before.roles.map((role) => role.name) },
    after: { roleIds },
    meta,
  });
}

export async function setStaffActive(
  db: Database,
  userId: string,
  active: boolean,
  actorUserId: string,
  meta?: RequestMeta,
): Promise<void> {
  if (!active && userId === actorUserId)
    throw new StaffRefused("You cannot switch off your own access.");
  if (!active && (await managersBesides(db, userId)) === 0)
    throw new StaffRefused(
      "This is the last person who can manage staff; give someone else that role first.",
    );
  await db
    .update(s.adminUsers)
    .set({ isActive: active, updatedAt: sql`now()` })
    .where(eq(s.adminUsers.userId, userId));
  if (!active) await endStaffSessions(db, userId);
  await auditStaff(db, {
    action: active ? "staff.reactivated" : "staff.deactivated",
    actorUserId,
    entityType: "user",
    entityId: userId,
    meta,
  });
}

/** For a lost phone: the person sets up their authenticator app again at their next sign-in. */
export async function resetSecondStep(
  db: Database,
  userId: string,
  actorUserId: string,
  meta?: RequestMeta,
): Promise<void> {
  await db.delete(s.twoFactors).where(eq(s.twoFactors.userId, userId));
  await db
    .update(s.users)
    .set({ twoFactorEnabled: false })
    .where(eq(s.users.id, userId));
  await endStaffSessions(db, userId);
  await auditStaff(db, {
    action: "staff.authenticator_reset",
    actorUserId,
    entityType: "user",
    entityId: userId,
    meta,
  });
}

// ---------------------------------------------------------------- roles

export type RoleListing = {
  id: string;
  code: string;
  name: string;
  description: string;
  isSystem: boolean;
  permissions: PermissionCode[];
  people: number;
};

export async function listRoles(db: Database): Promise<RoleListing[]> {
  const roles = await db.select().from(s.roles).orderBy(asc(s.roles.name));
  const grants = await db.select().from(s.rolePermissions);
  const holders = await db
    .select({
      roleId: s.adminUserRoles.roleId,
      n: sql<number>`count(*)::int`,
    })
    .from(s.adminUserRoles)
    .groupBy(s.adminUserRoles.roleId);
  return roles.map((role) => ({
    id: role.id,
    code: role.code,
    name: role.name,
    description: role.description,
    isSystem: role.isSystem,
    permissions: grants
      .filter((grant) => grant.roleId === role.id)
      .map((grant) => grant.permissionCode as PermissionCode),
    people: holders.find((h) => h.roleId === role.id)?.n ?? 0,
  }));
}

/** Creates or edits a role. The Owner role always keeps every permission. */
export async function saveRole(
  db: Database,
  input: {
    id?: string;
    name: string;
    description: string;
    permissions: string[];
  },
  actorUserId: string,
  meta?: RequestMeta,
): Promise<string> {
  const name = input.name.trim().slice(0, 60);
  if (!name) throw new StaffRefused("Give the role a name.");
  const known = new Set<string>(permissionList.map((p) => p.code));
  const chosen = [...new Set(input.permissions)].filter((code) =>
    known.has(code),
  );
  if (chosen.length === 0)
    throw new StaffRefused("A role needs at least one permission.");
  const roleId = await db.transaction(async (tx) => {
    let id = input.id;
    if (id) {
      const [role] = await tx.select().from(s.roles).where(eq(s.roles.id, id));
      if (!role) throw new StaffRefused("This role no longer exists.");
      if (role.code === "owner")
        throw new StaffRefused("The Owner role always has every permission.");
      await tx
        .update(s.roles)
        .set({ name, description: input.description.trim().slice(0, 200) })
        .where(eq(s.roles.id, id));
      await tx
        .delete(s.rolePermissions)
        .where(eq(s.rolePermissions.roleId, id));
    } else {
      // Codes are letters and underscores: the name, then a few random letters to keep it unique.
      const base = name
        .toLowerCase()
        .replace(/[^a-z]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 30);
      const suffix = Array.from(
        { length: 5 },
        () => "abcdefghijklmnopqrstuvwxyz"[randomInt(26)],
      ).join("");
      const [role] = await tx
        .insert(s.roles)
        .values({
          code: `${base || "role"}_${suffix}`,
          name,
          description: input.description.trim().slice(0, 200),
        })
        .returning({ id: s.roles.id });
      id = role!.id;
    }
    await tx
      .insert(s.rolePermissions)
      .values(chosen.map((code) => ({ roleId: id!, permissionCode: code })));
    if ((await managersBesides(tx, null)) === 0)
      throw new StaffRefused(
        "Someone must always be able to manage staff: keep that permission with at least one active person.",
      );
    return id!;
  });
  await auditStaff(db, {
    action: input.id ? "role.changed" : "role.created",
    actorUserId,
    entityType: "role",
    entityId: roleId,
    after: { name, permissions: chosen },
    meta,
  });
  return roleId;
}

export async function deleteRole(
  db: Database,
  roleId: string,
  actorUserId: string,
  meta?: RequestMeta,
): Promise<void> {
  const [role] = await db.select().from(s.roles).where(eq(s.roles.id, roleId));
  if (!role) return;
  if (role.isSystem)
    throw new StaffRefused("Built-in roles cannot be deleted.");
  const [held] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.adminUserRoles)
    .where(eq(s.adminUserRoles.roleId, roleId));
  if ((held?.n ?? 0) > 0)
    throw new StaffRefused(
      "People still have this role; give them another one first.",
    );
  await db.delete(s.roles).where(eq(s.roles.id, roleId));
  await auditStaff(db, {
    action: "role.deleted",
    actorUserId,
    entityType: "role",
    entityId: roleId,
    before: { name: role.name },
    meta,
  });
}
