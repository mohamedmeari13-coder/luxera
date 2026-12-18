import "server-only";
import { cookies } from "next/headers";

/*
 * An order's private link (?k=… from the order email or the payment return) is moved into a
 * cookie for that order the first time it is opened, and the address bar is cleaned. Reloading
 * still works, and the key never sits in the address where browser history, shared screenshots
 * or measuring tools could pick it up.
 */

export const ORDER_ACCESS_DAYS = 30;

export const orderAccessCookie = (number: string) => `lx_oa_${number}`;

const TOKEN = /^[A-Za-z0-9_-]{20,100}$/;

/** The key from the address, else the one kept for this order in this browser. */
export async function orderAccessToken(
  number: string,
  fromQuery: string | null | undefined,
): Promise<string | null> {
  if (fromQuery && TOKEN.test(fromQuery)) return fromQuery;
  const kept = (await cookies()).get(orderAccessCookie(number))?.value;
  return kept && TOKEN.test(kept) ? kept : null;
}

export function isAccessToken(value: string): boolean {
  return TOKEN.test(value);
}

/** A purchase is reported to measuring tools only while fresh (the order page can be reopened for months). */
export function paidRecently(paidAt: Date | null, now = new Date()): boolean {
  return (
    paidAt !== null && now.getTime() - paidAt.getTime() < 2 * 24 * 3600_000
  );
}
