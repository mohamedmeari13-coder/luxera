/*
 * The visitor's answer to the cookie question, kept in a first-party cookie for 180 days.
 * "necessary" cookies (bag, sign-in, language) never need consent and are not part of this.
 */

export const CONSENT_COOKIE = "lx_consent";
export const CONSENT_DAYS = 180;

export type Consent = {
  analytics: boolean;
  marketing: boolean;
  /** When it was given (ms), so a later change of tools can ask again. */
  at: number;
};

/** Cookie text: "1.<analytics 0|1>.<marketing 0|1>.<time>". */
export function writeConsent(consent: Consent): string {
  return `1.${consent.analytics ? 1 : 0}.${consent.marketing ? 1 : 0}.${consent.at}`;
}

export function readConsent(value: string | undefined | null): Consent | null {
  const match = /^1\.([01])\.([01])\.(\d{10,16})$/.exec(value ?? "");
  if (!match) return null;
  return {
    analytics: match[1] === "1",
    marketing: match[2] === "1",
    at: Number(match[3]),
  };
}
