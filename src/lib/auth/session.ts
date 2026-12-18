import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getDb } from "@/db";
import type { Locale } from "@/i18n/config";
import { requestMeta } from "@/lib/security/request";
import {
  consumeLinkToken,
  createSession,
  endSession,
  issueLinkToken,
  linkTokenOwner,
  SESSION_DAYS,
  sessionCustomer,
  type Customer,
} from "./core";

/*
 * The sign-in cookie. On a deployed site its name starts with __Host-, which browsers only accept
 * over HTTPS, for this exact host and the whole site: it cannot be set by a subdomain or read by
 * page scripts (HttpOnly).
 */
const secure = process.env.NODE_ENV === "production";
export const SESSION_COOKIE = secure ? "__Host-lux_session" : "lux_session";

/** This request's signed-in customer, looked up once per request. */
export const getSession = cache(
  async (): Promise<{ sessionId: string; customer: Customer } | null> => {
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    if (!token) return null;
    return sessionCustomer(await getDb(), token);
  },
);

export async function getCustomer(): Promise<Customer | null> {
  return (await getSession())?.customer ?? null;
}

/** For account pages: the customer, or a trip to sign-in that comes back here afterwards. */
export async function requireCustomer(
  locale: Locale,
  returnPath: string,
): Promise<{ sessionId: string; customer: Customer }> {
  const session = await getSession();
  if (!session)
    redirect(
      `/${locale}/account/sign-in?next=${encodeURIComponent(returnPath)}`,
    );
  return session;
}

/** Signs in on this device with a brand-new token (never reusing one from before sign-in). */
export async function startSession(userId: string): Promise<void> {
  const jar = await cookies();
  const old = jar.get(SESSION_COOKIE)?.value;
  const db = await getDb();
  if (old) await endSession(db, old);
  const token = await createSession(db, userId, await requestMeta());
  jar.set(SESSION_COOKIE, token, {
    path: "/",
    httpOnly: true,
    secure,
    sameSite: "lax",
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
}

/*
 * Between the password and the authenticator code. The cookie holds a one-time token (kept in the
 * database only as a hash) that lasts ten minutes; the code page and its action read it.
 */
const CODE_STEP_COOKIE = secure ? "__Host-lux_signin_step" : "lux_signin_step";
export const CODE_STEP_MINUTES = 10;

export async function beginCodeStep(userId: string): Promise<void> {
  const token = await issueLinkToken(
    await getDb(),
    "signin_step",
    userId,
    CODE_STEP_MINUTES,
  );
  (await cookies()).set(CODE_STEP_COOKIE, token, {
    path: "/",
    httpOnly: true,
    secure,
    sameSite: "lax",
    maxAge: CODE_STEP_MINUTES * 60,
  });
}

/** The sign-in waiting for its code, if there is one and it is still good. */
export async function codeStep(): Promise<{
  token: string;
  userId: string;
} | null> {
  const token = (await cookies()).get(CODE_STEP_COOKIE)?.value;
  if (!token) return null;
  const userId = await linkTokenOwner(await getDb(), "signin_step", token);
  return userId ? { token, userId } : null;
}

/** Ends the waiting sign-in (used up by the right code, or given up). Actions only. */
export async function endCodeStep(token: string): Promise<void> {
  await consumeLinkToken(await getDb(), "signin_step", token);
  (await cookies()).delete(CODE_STEP_COOKIE);
}

export async function stopSession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await endSession(await getDb(), token);
  jar.delete(SESSION_COOKIE);
}
