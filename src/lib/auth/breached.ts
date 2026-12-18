import { createHash } from "node:crypto";
import type { Fetcher } from "@/lib/payments/http";

/*
 * Is a new password one that has appeared in a data leak? Uses Pwned Passwords' range search
 * (k-anonymity): only the first five characters of the password's SHA-1 hash are sent, the service
 * answers with every leaked hash that starts with them, and the match is made here. With
 * "Add-Padding" the answer's size says nothing either. If the service does not answer in time, the
 * password is not refused: this check adds to the length and common-password rules, it does not
 * replace them.
 */

const RANGE_URL = "https://api.pwnedpasswords.com/range/";
const TIMEOUT_MS = 2500;

export function breachCheckOn(
  source: Record<string, string | undefined> = process.env,
): boolean {
  const setting = source.PASSWORD_BREACH_CHECK;
  if (setting === "on") return true;
  if (setting === "off") return false;
  return source.APP_ENV === "production" || source.APP_ENV === "staging";
}

/** How often the password appears in known leaks (0: never), or null when it could not be checked. */
export async function timesLeaked(
  password: string,
  fetcher: Fetcher = (url, init) => fetch(url, init),
): Promise<number | null> {
  const hash = createHash("sha1").update(password, "utf8").digest("hex");
  const upper = hash.toUpperCase();
  const prefix = upper.slice(0, 5);
  const suffix = upper.slice(5);
  try {
    const response = await fetcher(`${RANGE_URL}${prefix}`, {
      headers: { "Add-Padding": "true", "User-Agent": "luxera-store" },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const text = await response.text();
    for (const line of text.split(/\r?\n/)) {
      const [candidate, count] = line.trim().split(":");
      if (candidate === suffix) return Number(count) || 0;
    }
    return 0;
  } catch {
    return null;
  }
}

/** True when the password must be refused: the check is on and the password is known from leaks. */
export async function passwordLeaked(
  password: string,
  fetcher?: Fetcher,
  source?: Record<string, string | undefined>,
): Promise<boolean> {
  if (!breachCheckOn(source)) return false;
  const times = await timesLeaked(password, fetcher);
  return times !== null && times > 0;
}
