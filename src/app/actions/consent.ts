"use server";

import { cookies } from "next/headers";
import {
  CONSENT_COOKIE,
  CONSENT_DAYS,
  writeConsent,
  type Consent,
} from "@/lib/analytics/consent";

/** The visitor's answer to the cookie question, remembered in this browser. */
export async function saveConsent(
  analytics: boolean,
  marketing: boolean,
): Promise<Consent> {
  const consent: Consent = {
    analytics: analytics === true,
    marketing: marketing === true,
    at: Date.now(),
  };
  (await cookies()).set(CONSENT_COOKIE, writeConsent(consent), {
    path: "/",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: CONSENT_DAYS * 24 * 60 * 60,
  });
  return consent;
}
