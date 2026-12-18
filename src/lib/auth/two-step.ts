import { and, eq, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { decryptSecret, encryptSecret } from "@/lib/staff/secrets";
import {
  newBackupCodes,
  newTotpSecret,
  normalizeBackupCode,
  otpauthUri,
  TOTP_PURPOSE,
  verifyTotp,
} from "@/lib/staff/totp";
import { sha256 } from "@/lib/security/tokens";

/*
 * Two-step sign-in for customers, optional: after the password, a six-digit code from an
 * authenticator app on the phone (or one of ten backup codes, each usable once). It uses the same
 * authenticator rules as the staff panel: the secret is stored encrypted, and each code works once.
 */

export const BACKUP_CODE_COUNT = 10;

/**
 * Staff keep their authenticator for the panel: it is managed there, never switched off or changed
 * from the shop.
 */
export async function isStaffAccount(
  db: Database,
  userId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: s.adminUsers.userId })
    .from(s.adminUsers)
    .where(eq(s.adminUsers.userId, userId));
  return Boolean(row);
}

async function factorOf(db: Database, userId: string) {
  const [row] = await db
    .select()
    .from(s.twoFactors)
    .where(eq(s.twoFactors.userId, userId));
  return row ?? null;
}

/** Whether this customer has switched two-step sign-in on. */
export async function usesTwoStep(
  db: Database,
  userId: string,
): Promise<boolean> {
  const factor = await factorOf(db, userId);
  return Boolean(factor?.confirmedAt);
}

/** How many backup codes are left, or null when two-step sign-in is off. */
export async function backupCodesLeft(
  db: Database,
  userId: string,
): Promise<number | null> {
  const factor = await factorOf(db, userId);
  if (!factor?.confirmedAt) return null;
  return (JSON.parse(factor.backupCodes) as string[]).length;
}

/**
 * The secret to scan while setting up. The same one is shown until it is confirmed, so reloading the
 * page does not change the code the app already has.
 */
export async function setupSecret(
  db: Database,
  userId: string,
  issuer: string,
  account: string,
): Promise<{ secret: string; uri: string } | null> {
  if (await isStaffAccount(db, userId)) return null;
  const factor = await factorOf(db, userId);
  if (factor?.confirmedAt) return null;
  let secret = factor ? decryptSecret(TOTP_PURPOSE, factor.secret) : null;
  if (!secret) {
    secret = newTotpSecret();
    await db
      .insert(s.twoFactors)
      .values({
        userId,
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
  return { secret, uri: otpauthUri(issuer, account, secret) };
}

/**
 * Confirms the set-up with a code from the app. Returns the backup codes (shown once, kept only as
 * hashes), or null when the code is wrong.
 */
export async function confirmSetup(
  db: Database,
  userId: string,
  code: string,
  now = Date.now(),
): Promise<string[] | null> {
  const factor = await factorOf(db, userId);
  if (!factor || factor.confirmedAt) return null;
  const secret = decryptSecret(TOTP_PURPOSE, factor.secret);
  if (!secret) return null;
  const step = verifyTotp(secret, code, now, factor.lastUsedStep);
  if (step === null) return null;
  const codes = newBackupCodes(BACKUP_CODE_COUNT);
  await db.transaction(async (tx) => {
    await tx
      .update(s.twoFactors)
      .set({
        confirmedAt: sql`now()`,
        lastUsedStep: step,
        backupCodes: JSON.stringify(codes.map((one) => sha256(one))),
      })
      .where(eq(s.twoFactors.id, factor.id));
    await tx
      .update(s.users)
      .set({ twoFactorEnabled: true, updatedAt: sql`now()` })
      .where(eq(s.users.id, userId));
  });
  return codes;
}

/**
 * Checks a code at sign-in or before a change: an authenticator code (each works once), or a backup
 * code (used up). True when accepted.
 */
export async function checkCode(
  db: Database,
  userId: string,
  input: string,
  now = Date.now(),
): Promise<{ accepted: boolean; usedBackup: boolean }> {
  const factor = await factorOf(db, userId);
  if (!factor?.confirmedAt) return { accepted: false, usedBackup: false };
  const secret = decryptSecret(TOTP_PURPOSE, factor.secret);
  if (secret) {
    const step = verifyTotp(secret, input, now, factor.lastUsedStep);
    if (step !== null) {
      // Only one request can move the step forward: a code is accepted once.
      const moved = await db
        .update(s.twoFactors)
        .set({ lastUsedStep: step })
        .where(
          and(
            eq(s.twoFactors.id, factor.id),
            factor.lastUsedStep === null
              ? sql`${s.twoFactors.lastUsedStep} IS NULL`
              : eq(s.twoFactors.lastUsedStep, factor.lastUsedStep),
          ),
        )
        .returning({ id: s.twoFactors.id });
      return { accepted: moved.length > 0, usedBackup: false };
    }
  }
  const backup = normalizeBackupCode(input);
  const hashes = JSON.parse(factor.backupCodes) as string[];
  if (!backup || !hashes.includes(sha256(backup)))
    return { accepted: false, usedBackup: false };
  const left = hashes.filter((hash) => hash !== sha256(backup));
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
  return { accepted: used.length > 0, usedBackup: used.length > 0 };
}

/** Switches two-step sign-in off (the caller has checked the password and a code). */
export async function turnOffTwoStep(
  db: Database,
  userId: string,
): Promise<void> {
  if (await isStaffAccount(db, userId))
    throw new Error("A staff member's authenticator is managed in the panel.");
  await db.transaction(async (tx) => {
    await tx.delete(s.twoFactors).where(eq(s.twoFactors.userId, userId));
    await tx
      .update(s.users)
      .set({ twoFactorEnabled: false, updatedAt: sql`now()` })
      .where(eq(s.users.id, userId));
  });
}

/** Ten new backup codes in place of the old ones (the caller has checked a code). */
export async function replaceBackupCodes(
  db: Database,
  userId: string,
): Promise<string[] | null> {
  if (await isStaffAccount(db, userId)) return null;
  const factor = await factorOf(db, userId);
  if (!factor?.confirmedAt) return null;
  const codes = newBackupCodes(BACKUP_CODE_COUNT);
  await db
    .update(s.twoFactors)
    .set({ backupCodes: JSON.stringify(codes.map((one) => sha256(one))) })
    .where(eq(s.twoFactors.id, factor.id));
  return codes;
}
