/*
 * Locking the shop to Cloudflare. A host usually gives the app its own public address too
 * (e.g. something.up.railway.app), and a request sent there skips Cloudflare's WAF and DDoS
 * protection, and can claim any visitor address in CF-Connecting-IP. With ORIGIN_SECRET set,
 * Cloudflare adds that secret to every request it passes on (a Transform Rule, docs/deployment.md):
 * - pages asked for without it are refused (src/proxy.ts);
 * - the attempt limits trust CF-Connecting-IP only on requests that carry it, and count everything
 *   else as one shared address, so faking addresses gains nothing.
 * No server-only import: the proxy uses this too.
 */

/** The request header Cloudflare adds. */
export const ORIGIN_HEADER = "x-origin-secret";

/** The address every request without the secret is counted as, for attempt limits and records. */
export const UNVERIFIED_ADDRESS = "unverified";

/** The configured secret, or null when the shop isn't locked to Cloudflare. */
export function originSecret(
  source: Record<string, string | undefined> = process.env,
): string | null {
  const value = source.ORIGIN_SECRET?.trim();
  return value ? value : null;
}

/** Whether a request carries the secret (compared in constant time). True when none is set. */
export function cameThroughCdn(
  given: string | null,
  secret: string | null,
): boolean {
  if (secret === null) return true;
  if (given === null || given.length !== secret.length) return false;
  let difference = 0;
  for (let i = 0; i < secret.length; i++)
    difference |= given.charCodeAt(i) ^ secret.charCodeAt(i);
  return difference === 0;
}

/**
 * The visitor's address, for attempt limits and sign-in records. Locked to Cloudflare: Cloudflare's
 * CF-Connecting-IP, only on requests carrying the secret. Otherwise the host's proxy headers
 * (CF-Connecting-IP, X-Real-IP, else the first X-Forwarded-For entry).
 */
export function clientAddress(
  header: (name: string) => string | null,
  secret: string | null = originSecret(),
): string | null {
  const usable = (ip: string | null | undefined) =>
    ip && ip.length <= 64 ? ip : null;
  if (secret !== null) {
    if (!cameThroughCdn(header(ORIGIN_HEADER), secret))
      return UNVERIFIED_ADDRESS;
    return usable(header("cf-connecting-ip")) ?? UNVERIFIED_ADDRESS;
  }
  const forwarded = header("x-forwarded-for")?.split(",")[0]?.trim();
  return usable(
    header("cf-connecting-ip") ?? header("x-real-ip") ?? forwarded ?? null,
  );
}
