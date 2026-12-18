/*
 * The invite link: /{locale}?ref=CODE. The proxy remembers the code in a cookie for 30 days, and the
 * account created in that browser is linked to the customer who shared it. Kept free of server
 * imports, because the proxy runs it on every page.
 */

export const REFERRAL_COOKIE = "lx_ref";
export const REFERRAL_DAYS = 30;

/** Eight capitals and digits, without the ones easily mistaken (0 and O, 1 and I). */
export const REFERRAL_CODE = /^[A-HJ-NP-Z2-9]{8}$/;

export function referralFrom(value: string | null | undefined): string | null {
  const code = value?.trim().toUpperCase() ?? "";
  return REFERRAL_CODE.test(code) ? code : null;
}
