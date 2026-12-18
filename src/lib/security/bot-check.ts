import "server-only";
import { randomUUID } from "node:crypto";
import { BOT_CHECK_HOST, botCheckConfig } from "./bot-check-config";

/*
 * The bot check on forms a program could abuse: sign-in, account creation, the password and
 * confirmation links, the contact form and the newsletter. Cloudflare Turnstile decides in the
 * visitor's browser, usually without showing anything; the page sends its answer (a one-use token)
 * with the form, and the server asks Cloudflare whether the token is good.
 *
 * Off until both keys are set (see .env.example). The attempt limits work either way.
 *
 * Only a visitor's failed check refuses the form. A Cloudflare outage or a mistake in the keys lets
 * the form through (and says so in the server log): a fault on our side must never lock every
 * customer out of their account. The attempt limits still hold then.
 */

const VERIFY = `${BOT_CHECK_HOST}/turnstile/v0/siteverify`;
/** The field the page's widget fills (see components/BotCheck). */
export const BOT_CHECK_FIELD = "botcheck";
// Cloudflare's answers that mean the visitor's check failed, not ours.
const VISITOR_FAILED = new Set([
  "missing-input-response",
  "invalid-input-response",
  "timeout-or-duplicate",
]);

export type BotCheckResult = "passed" | "failed" | "unavailable";
type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export async function verifyBotCheck(
  token: unknown,
  options: {
    secret: string;
    ip: string | null;
    /** The form's name, given to the widget too; a token made for another form is refused. */
    action: string;
    fetcher?: Fetcher;
  },
): Promise<BotCheckResult> {
  if (typeof token !== "string" || token.length === 0 || token.length > 2048)
    return "failed";
  const fetcher = options.fetcher ?? fetch;
  try {
    const response = await fetcher(VERIFY, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        secret: options.secret,
        response: token,
        ...(options.ip ? { remoteip: options.ip } : {}),
        idempotency_key: randomUUID(),
      }),
      signal: AbortSignal.timeout(5000),
    });
    // Cloudflare answers 400 for a wrong secret and 200 for a failed visitor: read the reasons either way.
    const result = ((await response.json().catch(() => null)) ?? {}) as {
      success?: boolean;
      action?: string;
      "error-codes"?: string[];
    };
    if (response.ok && result.success === true)
      return result.action && result.action !== options.action
        ? "failed"
        : "passed";
    const codes = result["error-codes"] ?? [];
    const ours = codes.some((code) => code.includes("secret"));
    if (!ours && codes.some((code) => VISITOR_FAILED.has(code)))
      return "failed";
    console.error(
      `Bot check: Cloudflare answered ${response.status} (${codes.join(", ") || "no reason"}); the form was let through.${ours ? " Check TURNSTILE_SECRET_KEY." : ""}`,
    );
    return "unavailable";
  } catch (error) {
    console.error(
      "Bot check: Cloudflare could not be reached; the form was let through.",
      error instanceof Error ? error.message : error,
    );
    return "unavailable";
  }
}

/** Whether a form may go ahead. Always yes while the bot check is off. */
export async function botCheckPassed(
  formData: FormData,
  action: string,
  ip: string | null,
): Promise<boolean> {
  if (!botCheckConfig()) return true;
  const result = await verifyBotCheck(formData.get(BOT_CHECK_FIELD), {
    secret: process.env.TURNSTILE_SECRET_KEY?.trim() ?? "",
    ip,
    action,
  });
  return result !== "failed";
}
