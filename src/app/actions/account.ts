"use server";

import { eq, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { after } from "next/server";
import { getDb } from "@/db";
import { customerProfiles, users } from "@/db/schema";
import { isLocale, locales, type Locale } from "@/i18n/config";
import { fill, getDictionary } from "@/i18n/dictionaries";
import { auditCustomer } from "@/lib/audit";
import {
  checkPassword,
  consumeLinkToken,
  endSessions,
  issueLinkToken,
  linkTokenOwner,
  markEmailConfirmed,
  normalizeEmail,
  passwordMatches,
  register,
  RESET_LINK_MINUTES,
  setPassword,
  VERIFY_LINK_HOURS,
} from "@/lib/auth/core";
import { passwordLeaked } from "@/lib/auth/breached";
import { botCheckPassed } from "@/lib/security/bot-check";
import { passwordProblem } from "@/lib/auth/password";
import { safeReturnPath } from "@/lib/auth/return-path";
import {
  beginCodeStep,
  CODE_STEP_MINUTES,
  codeStep,
  endCodeStep,
  getSession,
  startSession,
  stopSession,
} from "@/lib/auth/session";
import { checkCode, usesTwoStep } from "@/lib/auth/two-step";
import { adoptGuestBag } from "@/lib/bag/session";
import { env } from "@/lib/env";
import {
  field,
  isEmail,
  normalizePhone,
  secret,
  type FormState,
} from "@/lib/forms";
import { mailIsAvailable, sendAccountMail } from "@/lib/mail";
import { attachReferral } from "@/lib/marketing/loyalty";
import { REFERRAL_COOKIE, referralFrom } from "@/lib/marketing/referral-link";
import { notifyWelcome } from "@/lib/messages/service";
import {
  clearLimit,
  countAttempt,
  isOverLimit,
} from "@/lib/security/rate-limit";
import { requestMeta } from "@/lib/security/request";
import { sha256 } from "@/lib/security/tokens";
import { getBrandName } from "@/lib/store-settings";

/*
 * Account actions. Each one reads its language from the form, checks every input on the server,
 * counts attempts where guessing is possible, and answers in the customer's language.
 * Next.js only runs these for requests from this site's own pages (it checks Origin against Host).
 */

const MINUTE = 60;

function formLocale(formData: FormData): Locale {
  const value = formData.get("locale");
  return typeof value === "string" && isLocale(value) ? value : "en";
}

function texts(locale: Locale) {
  const dict = getDictionary(locale);
  return { account: dict.account, forms: dict.forms };
}

const ipKey = (scope: string, ip: string | null) =>
  `${scope}:ip:${sha256(ip ?? "unknown")}`;
const emailKey = (scope: string, email: string) =>
  `${scope}:email:${sha256(email)}`;

function tooMany(locale: Locale, seconds: number): FormState {
  return {
    status: "error",
    message: fill(texts(locale).account.tooManyAttempts, {
      minutes: Math.max(1, Math.ceil(seconds / MINUTE)),
    }),
  };
}

function passwordError(
  locale: Locale,
  password: string,
  email?: string,
): string | undefined {
  const t = texts(locale).account;
  const problem = passwordProblem(password, email);
  if (!problem) return undefined;
  return {
    tooShort: t.passwordTooShort,
    tooLong: t.passwordTooLong,
    common: t.passwordCommon,
    containsEmail: t.passwordContainsEmail,
  }[problem];
}

const link = (locale: Locale, page: string, token: string) =>
  `${env().APP_URL}/${locale}/account/${page}?token=${encodeURIComponent(token)}`;

/** Emails to an existing account go out in the language its owner chose under "Your details". */
async function accountLocale(
  db: Awaited<ReturnType<typeof getDb>>,
  userId: string,
  fallback: Locale,
): Promise<Locale> {
  const [row] = await db
    .select({ locale: users.preferredLocale })
    .from(users)
    .where(eq(users.id, userId));
  return row?.locale && isLocale(row.locale) ? row.locale : fallback;
}

// ---------- Sign in ----------

export async function signIn(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const t = texts(locale);
  const email = normalizeEmail(field(formData, "email"));
  const password = secret(formData, "password");
  const values = { email };
  const fields: Record<string, string> = {};
  if (!isEmail(email)) fields.email = t.forms.emailInvalid;
  if (!password) fields.password = t.account.required;
  if (Object.keys(fields).length > 0)
    return { status: "error", fields, values };

  const db = await getDb();
  const meta = await requestMeta();
  const byIp = await countAttempt(
    db,
    ipKey("signin", meta.ip),
    30,
    15 * MINUTE,
  );
  if (!byIp.allowed)
    return { ...tooMany(locale, byIp.retryAfterSeconds), values };
  // Before the account's own limit, so a program cannot lock a customer out by guessing.
  if (!(await botCheckPassed(formData, "signin", meta.ip)))
    return { status: "error", message: t.forms.botCheckFailed, values };
  const accountKey = emailKey("signin", email);
  const byAccount = await isOverLimit(db, accountKey, 8);
  if (!byAccount.allowed)
    return { ...tooMany(locale, byAccount.retryAfterSeconds), values };

  const result = await checkPassword(db, email, password);
  if (result.kind === "wrong") {
    const failures = await countAttempt(db, accountKey, 8, 15 * MINUTE);
    if (!failures.allowed)
      await auditCustomer(db, {
        action: "customer.sign_in_locked",
        userId: null,
        meta,
        entityType: "email",
        entityId: sha256(email),
      });
    return { status: "error", message: t.account.wrongCredentials, values };
  }
  if (result.kind === "unconfirmed") {
    return {
      status: "error",
      message: fill(t.account.unconfirmed, { email }),
      values,
      flags: { unconfirmed: true },
    };
  }
  await clearLimit(db, accountKey);
  const next = safeReturnPath(locale, formData.get("next"));
  if (await usesTwoStep(db, result.userId)) {
    // The password was right; the sign-in now waits for the authenticator code.
    await beginCodeStep(result.userId);
    await auditCustomer(db, {
      action: "customer.sign_in_password_ok",
      userId: result.userId,
      meta,
    });
    redirect(
      `/${locale}/account/sign-in/code?next=${encodeURIComponent(next)}`,
    );
  }
  await startSession(result.userId);
  await adoptGuestBag(result.userId);
  await auditCustomer(db, {
    action: "customer.sign_in",
    userId: result.userId,
    meta,
  });
  redirect(next);
}

/** The second step: a code from the authenticator app, or a backup code. Five tries. */
export async function completeSignInCode(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const t = texts(locale);
  const step = await codeStep();
  if (!step) redirect(`/${locale}/account/sign-in?expired=1`);
  const code = field(formData, "code");
  if (!code) return { status: "error", fields: { code: t.account.required } };
  const db = await getDb();
  const meta = await requestMeta();
  const tries = await countAttempt(
    db,
    `signin-code:${sha256(step.token)}`,
    5,
    CODE_STEP_MINUTES * MINUTE,
  );
  if (!tries.allowed) {
    await endCodeStep(step.token);
    await auditCustomer(db, {
      action: "customer.sign_in_code_locked",
      userId: step.userId,
      meta,
    });
    redirect(`/${locale}/account/sign-in?expired=1`);
  }
  const [user] = await db
    .select({ status: users.status })
    .from(users)
    .where(eq(users.id, step.userId));
  const result =
    user?.status === "active"
      ? await checkCode(db, step.userId, code)
      : { accepted: false, usedBackup: false };
  if (!result.accepted) {
    await auditCustomer(db, {
      action: "customer.sign_in_code_wrong",
      userId: step.userId,
      meta,
    });
    if (tries.remaining === 0) {
      await endCodeStep(step.token);
      redirect(`/${locale}/account/sign-in?expired=1`);
    }
    return {
      status: "error",
      fields: { code: fill(t.account.codeWrong, { count: tries.remaining }) },
    };
  }
  await endCodeStep(step.token);
  await startSession(step.userId);
  await adoptGuestBag(step.userId);
  await auditCustomer(db, {
    action: result.usedBackup
      ? "customer.sign_in_backup_code"
      : "customer.sign_in",
    userId: step.userId,
    meta,
  });
  redirect(safeReturnPath(locale, formData.get("next")));
}

/** Sends the confirmation link again. Answers the same whether or not such an account exists. */
export async function resendConfirmation(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const t = texts(locale);
  const email = normalizeEmail(field(formData, "email"));
  if (!isEmail(email))
    return {
      status: "error",
      fields: { email: t.forms.emailInvalid },
      values: { email },
    };
  if (!mailIsAvailable())
    return { status: "error", message: t.account.registerUnavailable };
  const db = await getDb();
  const meta = await requestMeta();
  const byIp = await countAttempt(
    db,
    ipKey("resend", meta.ip),
    10,
    60 * MINUTE,
  );
  if (!byIp.allowed) return tooMany(locale, byIp.retryAfterSeconds);
  if (!(await botCheckPassed(formData, "resend", meta.ip)))
    return { status: "error", message: t.forms.botCheckFailed };
  const byEmail = await countAttempt(
    db,
    emailKey("resend", email),
    3,
    60 * MINUTE,
  );
  after(async () => {
    if (!byEmail.allowed) return;
    const [user] = await db
      .select({
        id: users.id,
        verified: users.emailVerified,
        status: users.status,
      })
      .from(users)
      .where(eq(users.email, email));
    if (!user || user.verified || user.status !== "active") return;
    const mailLocale = await accountLocale(db, user.id, locale);
    const token = await issueLinkToken(
      db,
      "verify",
      user.id,
      VERIFY_LINK_HOURS * 60,
    );
    await sendAccountMail(db, {
      to: email,
      userId: user.id,
      locale: mailLocale,
      template: "verifyEmail",
      brand: await getBrandName(),
      url: link(mailLocale, "confirm", token),
    });
  });
  return {
    status: "done",
    message: fill(t.account.resent, { email }),
    values: { email },
  };
}

// ---------- Create an account ----------

export async function createAccount(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const t = texts(locale);
  if (!mailIsAvailable())
    return { status: "error", message: t.account.registerUnavailable };
  const firstName = field(formData, "firstName");
  const lastName = field(formData, "lastName");
  const email = normalizeEmail(field(formData, "email"));
  const password = secret(formData, "password");
  const values = { firstName, lastName, email };

  const fields: Record<string, string> = {};
  for (const [name, value] of Object.entries({ firstName, lastName })) {
    if (!value) fields[name] = t.account.required;
    else if (value.length > 60)
      fields[name] = fill(t.account.tooLong, { max: 60 });
  }
  if (!isEmail(email)) fields.email = t.forms.emailInvalid;
  const weak = passwordError(locale, password, email);
  if (weak) fields.password = weak;
  if (Object.keys(fields).length > 0)
    return { status: "error", fields, values };

  const db = await getDb();
  const meta = await requestMeta();
  const byIp = await countAttempt(
    db,
    ipKey("register", meta.ip),
    10,
    60 * MINUTE,
  );
  if (!byIp.allowed)
    return { ...tooMany(locale, byIp.retryAfterSeconds), values };
  if (!(await botCheckPassed(formData, "register", meta.ip)))
    return { status: "error", message: t.forms.botCheckFailed, values };
  if (await passwordLeaked(password))
    return {
      status: "error",
      fields: { password: t.account.passwordLeaked },
      values,
    };
  const byEmail = await countAttempt(
    db,
    emailKey("register", email),
    5,
    60 * MINUTE,
  );

  const result = await register(db, {
    email,
    password,
    firstName,
    lastName,
    locale,
  });
  // An invite link opened in this browser links the new account to the friend who shared it.
  // The cookie goes either way, so the answer looks the same for a new address and a taken one.
  const jar = await cookies();
  const invitedBy = referralFrom(jar.get(REFERRAL_COOKIE)?.value);
  if (invitedBy) {
    jar.delete(REFERRAL_COOKIE);
    if (result.kind !== "exists")
      await attachReferral(db, result.userId, invitedBy);
  }
  // The answer is the same for a new address and a taken one; only the email differs.
  after(async () => {
    if (!byEmail.allowed) return;
    const brand = await getBrandName();
    if (result.kind === "exists") {
      const mailLocale = await accountLocale(db, result.userId, locale);
      const token = await issueLinkToken(
        db,
        "reset",
        result.userId,
        RESET_LINK_MINUTES,
      );
      await sendAccountMail(db, {
        to: email,
        userId: result.userId,
        locale: mailLocale,
        template: "accountExists",
        brand,
        url: link(mailLocale, "reset", token),
      });
    } else {
      const token = await issueLinkToken(
        db,
        "verify",
        result.userId,
        VERIFY_LINK_HOURS * 60,
      );
      await sendAccountMail(db, {
        to: email,
        userId: result.userId,
        locale,
        template: "verifyEmail",
        brand,
        url: link(locale, "confirm", token),
      });
      await auditCustomer(db, {
        action: "customer.sign_up_started",
        userId: result.userId,
        meta,
      });
    }
  });
  return {
    status: "done",
    message: fill(t.account.checkInboxBody, { email }),
    values: { email },
  };
}

/** The confirmation link leads to a page with this button: a link scanner opening the email cannot use it up. */
export async function confirmEmail(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const db = await getDb();
  const meta = await requestMeta();
  const byIp = await countAttempt(
    db,
    ipKey("confirm", meta.ip),
    20,
    15 * MINUTE,
  );
  if (!byIp.allowed) return tooMany(locale, byIp.retryAfterSeconds);
  const userId = await consumeLinkToken(db, "verify", field(formData, "token"));
  if (!userId)
    return { status: "error", message: texts(locale).account.linkInvalid };
  await markEmailConfirmed(db, userId);
  await startSession(userId);
  await adoptGuestBag(userId);
  await auditCustomer(db, { action: "customer.email_confirmed", userId, meta });
  const [confirmed] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, userId));
  if (confirmed)
    await notifyWelcome(db, { id: userId, email: confirmed.email, locale });
  redirect(`/${locale}/account?welcome=1`);
}

// ---------- Forgotten password ----------

export async function requestPasswordReset(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const t = texts(locale);
  if (!mailIsAvailable())
    return { status: "error", message: t.account.forgotUnavailable };
  const email = normalizeEmail(field(formData, "email"));
  if (!isEmail(email))
    return {
      status: "error",
      fields: { email: t.forms.emailInvalid },
      values: { email },
    };
  const db = await getDb();
  const meta = await requestMeta();
  const byIp = await countAttempt(db, ipKey("reset", meta.ip), 10, 60 * MINUTE);
  if (!byIp.allowed)
    return { ...tooMany(locale, byIp.retryAfterSeconds), values: { email } };
  if (!(await botCheckPassed(formData, "forgot", meta.ip)))
    return {
      status: "error",
      message: t.forms.botCheckFailed,
      values: { email },
    };
  const byEmail = await countAttempt(
    db,
    emailKey("reset", email),
    3,
    60 * MINUTE,
  );
  // Looked up after the answer is sent, so its timing says nothing about whether the account exists.
  after(async () => {
    if (!byEmail.allowed) return;
    const [user] = await db
      .select({ id: users.id, status: users.status })
      .from(users)
      .where(eq(users.email, email));
    if (!user || user.status !== "active") return;
    const mailLocale = await accountLocale(db, user.id, locale);
    const token = await issueLinkToken(
      db,
      "reset",
      user.id,
      RESET_LINK_MINUTES,
    );
    await sendAccountMail(db, {
      to: email,
      userId: user.id,
      locale: mailLocale,
      template: "resetPassword",
      brand: await getBrandName(),
      url: link(mailLocale, "reset", token),
    });
  });
  return {
    status: "done",
    message: fill(t.account.forgotSent, { email }),
    values: { email },
  };
}

export async function resetPassword(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const t = texts(locale);
  const token = field(formData, "token");
  const password = secret(formData, "password");
  const db = await getDb();
  const meta = await requestMeta();
  const byIp = await countAttempt(
    db,
    ipKey("reset-use", meta.ip),
    20,
    15 * MINUTE,
  );
  if (!byIp.allowed) return tooMany(locale, byIp.retryAfterSeconds);
  const invalid: FormState = {
    status: "error",
    message: t.account.linkInvalid,
    flags: { linkInvalid: true },
  };
  const owner = await linkTokenOwner(db, "reset", token);
  if (!owner) return invalid;
  const [user] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, owner));
  const weak = passwordError(locale, password, user?.email);
  if (weak) return { status: "error", fields: { password: weak } };
  if (await passwordLeaked(password))
    return { status: "error", fields: { password: t.account.passwordLeaked } };
  const userId = await consumeLinkToken(db, "reset", token);
  if (!userId) return invalid;
  await setPassword(db, userId, password);
  await markEmailConfirmed(db, userId);
  await endSessions(db, userId);
  if (await usesTwoStep(db, userId)) {
    // A reset link proves the email, not the phone: the authenticator code is still needed.
    await auditCustomer(db, {
      action: "customer.password_reset",
      userId,
      meta,
    });
    redirect(`/${locale}/account/sign-in?reset=two-step`);
  }
  await startSession(userId);
  await adoptGuestBag(userId);
  await auditCustomer(db, { action: "customer.password_reset", userId, meta });
  redirect(`/${locale}/account?reset=1`);
}

// ---------- Signed in ----------

export async function signOut(formData: FormData): Promise<void> {
  const locale = formLocale(formData);
  const session = await getSession();
  await stopSession();
  if (session)
    await auditCustomer(await getDb(), {
      action: "customer.sign_out",
      userId: session.customer.id,
      meta: await requestMeta(),
    });
  redirect(`/${locale}`);
}

export async function updateDetails(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const t = texts(locale);
  const session = await getSession();
  if (!session) redirect(`/${locale}/account/sign-in`);
  const firstName = field(formData, "firstName");
  const lastName = field(formData, "lastName");
  const phoneInput = field(formData, "phone");
  const language = field(formData, "language");
  const values = { firstName, lastName, phone: phoneInput, language };

  const fields: Record<string, string> = {};
  for (const [name, value] of Object.entries({ firstName, lastName })) {
    if (!value) fields[name] = t.account.required;
    else if (value.length > 60)
      fields[name] = fill(t.account.tooLong, { max: 60 });
  }
  const phone = phoneInput ? normalizePhone(phoneInput) : null;
  if (phoneInput && !phone) fields.phone = t.account.phoneInvalid;
  if (!(locales as readonly string[]).includes(language))
    fields.language = t.account.required;
  if (Object.keys(fields).length > 0)
    return { status: "error", fields, values };

  const db = await getDb();
  const userId = session.customer.id;
  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({ name: `${firstName} ${lastName}`, preferredLocale: language })
      .where(eq(users.id, userId));
    await tx
      .insert(customerProfiles)
      .values({ userId, firstName, lastName, phone })
      .onConflictDoUpdate({
        target: customerProfiles.userId,
        set: {
          firstName,
          lastName,
          phone,
          // A new number must be confirmed again before it receives marketing.
          phoneVerifiedAt: sql`CASE WHEN ${customerProfiles.phone} IS NOT DISTINCT FROM ${phone} THEN ${customerProfiles.phoneVerifiedAt} ELSE NULL END`,
        },
      });
  });
  return {
    status: "done",
    message: t.account.saved,
    values: { ...values, phone: phone ?? "" },
  };
}

export async function changePassword(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const t = texts(locale);
  const session = await getSession();
  if (!session) redirect(`/${locale}/account/sign-in`);
  const current = secret(formData, "currentPassword");
  const next = secret(formData, "password");
  const db = await getDb();
  const meta = await requestMeta();
  const limitKey = `password-change:user:${session.customer.id}`;
  const allowed = await countAttempt(db, limitKey, 8, 15 * MINUTE);
  if (!allowed.allowed) return tooMany(locale, allowed.retryAfterSeconds);
  if (!current)
    return { status: "error", fields: { currentPassword: t.account.required } };
  const weak = passwordError(locale, next, session.customer.email);
  if (weak) return { status: "error", fields: { password: weak } };
  if (await passwordLeaked(next))
    return { status: "error", fields: { password: t.account.passwordLeaked } };
  if (!(await passwordMatches(db, session.customer.id, current))) {
    return {
      status: "error",
      fields: { currentPassword: t.account.currentPasswordWrong },
    };
  }
  await setPassword(db, session.customer.id, next);
  await endSessions(db, session.customer.id, session.sessionId);
  await clearLimit(db, limitKey);
  await auditCustomer(db, {
    action: "customer.password_changed",
    userId: session.customer.id,
    meta,
  });
  return { status: "done", message: t.account.passwordChanged };
}

export async function signOutOtherDevices(formData: FormData): Promise<void> {
  const locale = formLocale(formData);
  const session = await getSession();
  if (!session) redirect(`/${locale}/account/sign-in`);
  const db = await getDb();
  await endSessions(db, session.customer.id, session.sessionId);
  await auditCustomer(db, {
    action: "customer.other_sessions_ended",
    userId: session.customer.id,
    meta: await requestMeta(),
  });
  refresh();
}
