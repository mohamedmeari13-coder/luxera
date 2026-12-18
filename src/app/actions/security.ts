"use server";

import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { getDb } from "@/db";
import { isLocale, type Locale } from "@/i18n/config";
import { fill, getDictionary } from "@/i18n/dictionaries";
import { DeletionRefused, requestDeletion } from "@/lib/account/deletion";
import { auditCustomer } from "@/lib/audit";
import { passwordMatches } from "@/lib/auth/core";
import { getSession, stopSession } from "@/lib/auth/session";
import {
  checkCode,
  confirmSetup,
  isStaffAccount,
  replaceBackupCodes,
  turnOffTwoStep,
  usesTwoStep,
} from "@/lib/auth/two-step";
import { field, secret, type FormState } from "@/lib/forms";
import { countAttempt } from "@/lib/security/rate-limit";
import { requestMeta } from "@/lib/security/request";

/*
 * The account's security settings: two-step sign-in (set up, new backup codes, turn off) and the
 * request to delete the account. Each needs the signed-in customer, and each change that weakens
 * the account asks for the password or a code again. Attempts are counted per account.
 */

const MINUTE = 60;

function formLocale(formData: FormData): Locale {
  const value = formData.get("locale");
  return typeof value === "string" && isLocale(value) ? value : "en";
}

async function signedIn(locale: Locale) {
  const session = await getSession();
  if (!session)
    redirect(
      `/${locale}/account/sign-in?next=${encodeURIComponent(`/${locale}/account/details`)}`,
    );
  return session.customer;
}

async function withinLimit(userId: string): Promise<{
  allowed: boolean;
  minutes: number;
}> {
  const limit = await countAttempt(
    await getDb(),
    `account-security:${userId}`,
    10,
    15 * MINUTE,
  );
  return {
    allowed: limit.allowed,
    minutes: Math.max(1, Math.ceil(limit.retryAfterSeconds / MINUTE)),
  };
}

function tooMany(locale: Locale, minutes: number): FormState {
  return {
    status: "error",
    message: fill(getDictionary(locale).account.tooManyAttempts, { minutes }),
  };
}

/** Turns two-step sign-in on with the first code from the app; the backup codes come back once. */
export async function confirmTwoStep(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const t = getDictionary(locale).account;
  const customer = await signedIn(locale);
  const code = field(formData, "code");
  if (!code) return { status: "error", fields: { code: t.required } };
  const limit = await withinLimit(customer.id);
  if (!limit.allowed) return tooMany(locale, limit.minutes);
  const db = await getDb();
  if (await isStaffAccount(db, customer.id))
    return { status: "error", message: t.twoStepStaff };
  const codes = await confirmSetup(db, customer.id, code);
  if (!codes) return { status: "error", fields: { code: t.twoStepWrong } };
  await auditCustomer(db, {
    action: "customer.two_step_on",
    userId: customer.id,
    meta: await requestMeta(),
  });
  return { status: "done", lines: codes };
}

/** Ten new backup codes; the old ones stop working. Needs a code from the app. */
export async function newBackupCodes(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const t = getDictionary(locale).account;
  const customer = await signedIn(locale);
  const code = field(formData, "code");
  if (!code) return { status: "error", fields: { code: t.required } };
  const limit = await withinLimit(customer.id);
  if (!limit.allowed) return tooMany(locale, limit.minutes);
  const db = await getDb();
  if (await isStaffAccount(db, customer.id))
    return { status: "error", message: t.twoStepStaff };
  const checked = await checkCode(db, customer.id, code);
  if (!checked.accepted || checked.usedBackup)
    return { status: "error", fields: { code: t.twoStepWrong } };
  const codes = await replaceBackupCodes(db, customer.id);
  if (!codes) return { status: "error", message: t.somethingWrong };
  await auditCustomer(db, {
    action: "customer.backup_codes_replaced",
    userId: customer.id,
    meta: await requestMeta(),
  });
  return { status: "done", lines: codes };
}

/** Turns two-step sign-in off. Needs the password and a code (from the app or a backup code). */
export async function switchOffTwoStep(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const t = getDictionary(locale).account;
  const customer = await signedIn(locale);
  const password = secret(formData, "password");
  const code = field(formData, "code");
  const fields: Record<string, string> = {};
  if (!password) fields.password = t.required;
  if (!code) fields.code = t.required;
  if (Object.keys(fields).length > 0) return { status: "error", fields };
  const limit = await withinLimit(customer.id);
  if (!limit.allowed) return tooMany(locale, limit.minutes);
  const db = await getDb();
  if (await isStaffAccount(db, customer.id))
    return { status: "error", message: t.twoStepStaff };
  if (!(await usesTwoStep(db, customer.id)))
    return { status: "done", message: t.twoStepTurnedOff };
  if (!(await passwordMatches(db, customer.id, password)))
    return { status: "error", fields: { password: t.currentPasswordWrong } };
  const checked = await checkCode(db, customer.id, code);
  if (!checked.accepted)
    return { status: "error", fields: { code: t.twoStepWrong } };
  await turnOffTwoStep(db, customer.id);
  await auditCustomer(db, {
    action: "customer.two_step_off",
    userId: customer.id,
    meta: await requestMeta(),
  });
  refresh();
  return { status: "done", message: t.twoStepTurnedOff };
}

/**
 * The customer asks to delete the account: it closes now (signed out everywhere, no more offers),
 * and staff erase the details once no order is still on its way. Needs the password and the tick.
 */
export async function deleteMyAccount(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const t = getDictionary(locale).account;
  const customer = await signedIn(locale);
  const password = secret(formData, "password");
  const fields: Record<string, string> = {};
  if (!password) fields.password = t.required;
  if (formData.get("confirm") !== "yes") fields.confirm = t.deleteMustConfirm;
  if (Object.keys(fields).length > 0) return { status: "error", fields };
  const limit = await withinLimit(customer.id);
  if (!limit.allowed) return tooMany(locale, limit.minutes);
  const db = await getDb();
  if (await isStaffAccount(db, customer.id))
    return { status: "error", message: t.deleteStaff };
  if (!(await passwordMatches(db, customer.id, password)))
    return { status: "error", fields: { password: t.currentPasswordWrong } };
  try {
    await requestDeletion(db, customer.id);
  } catch (error) {
    if (error instanceof DeletionRefused)
      return { status: "error", message: t.somethingWrong };
    throw error;
  }
  await auditCustomer(db, {
    action: "customer.deletion_requested",
    userId: customer.id,
    meta: await requestMeta(),
  });
  await stopSession();
  redirect(`/${locale}/account/sign-in?deleted=1`);
}
