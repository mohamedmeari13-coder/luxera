/*
 * Whether the bot check (Cloudflare Turnstile) is on: only when both TURNSTILE_SITE_KEY and
 * TURNSTILE_SECRET_KEY are set. The site key is public by design (it goes in the page); the secret
 * stays on the server (lib/security/bot-check). Read by the proxy for the page's script policy, so it
 * has no server-only imports.
 */
export type BotCheckConfig = { siteKey: string };

export function botCheckConfig(
  source: Record<string, string | undefined> = process.env,
): BotCheckConfig | null {
  const siteKey = source.TURNSTILE_SITE_KEY?.trim() ?? "";
  const secret = source.TURNSTILE_SECRET_KEY?.trim() ?? "";
  return siteKey && secret ? { siteKey } : null;
}

/** Where Cloudflare serves the check from: its script and the frame it may show. */
export const BOT_CHECK_HOST = "https://challenges.cloudflare.com";
