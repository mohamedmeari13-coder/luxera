import { minorUnits, type CurrencyCode } from "@/lib/money/currencies";
import { ProviderError } from "./types";

/** The fetch adapters use. Tests pass their own, so no test ever calls a real provider. */
export type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

export type HttpResult = { status: number; ok: boolean; json: unknown };

/**
 * One call to a provider: 20-second timeout, no caching, the reply parsed as JSON when it is JSON.
 * A network failure or a 5xx is "retryable"; the caller decides what that means for the customer.
 */
export async function call(
  fetcher: Fetcher,
  provider: string,
  url: string,
  init: RequestInit,
): Promise<HttpResult> {
  let response: Response;
  try {
    response = await fetcher(url, {
      ...init,
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new ProviderError(`${provider} could not be reached`, true);
  }
  const text = await response.text();
  let json: unknown = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  if (response.status >= 500)
    throw new ProviderError(`${provider} answered ${response.status}`, true);
  return { status: response.status, ok: response.ok, json };
}

/** Reads a nested value from a provider's JSON without trusting its shape. */
export function dig(value: unknown, ...path: Array<string | number>): unknown {
  let current = value;
  for (const key of path) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string | number, unknown>)[key];
  }
  return current;
}

export function text(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

/** 12345 ILS minor units → "123.45", the decimal form most provider APIs take. */
export function toDecimal(minor: number, currency: CurrencyCode): string {
  const digits = minorUnits[currency];
  const sign = minor < 0 ? "-" : "";
  const absolute = Math.abs(Math.trunc(minor))
    .toString()
    .padStart(digits + 1, "0");
  return digits === 0
    ? `${sign}${absolute}`
    : `${sign}${absolute.slice(0, -digits)}.${absolute.slice(-digits)}`;
}

/**
 * "123.45", 123.45 or "123.4" → 12345, read as text so no floating-point rounding can change an
 * amount. Anything else (more decimals than the currency has, signs, words) → null.
 */
export function toMinor(value: unknown, currency: CurrencyCode): number | null {
  const raw = typeof value === "number" ? String(value) : value;
  if (typeof raw !== "string") return null;
  const digits = minorUnits[currency];
  const match = /^(\d{1,12})(?:\.(\d+))?$/.exec(raw.trim());
  if (!match) return null;
  const fraction = (match[2] ?? "").replace(/0+$/, "");
  if (fraction.length > digits) return null;
  return (
    Number(match[1]) * 10 ** digits + Number(fraction.padEnd(digits, "0") || 0)
  );
}

/** Removes what must never be stored from a provider message: tokens, card numbers, personal data. */
export function scrub(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[deep]";
  if (Array.isArray(value))
    return value.slice(0, 50).map((item) => scrub(item, depth + 1));
  if (value === null || typeof value !== "object") {
    // Long digit runs could be card numbers: keep only the last four.
    if (typeof value === "string" && /\d{12,19}/.test(value))
      return value.replace(/\d{8,15}(\d{4})/g, "••••$1");
    return value;
  }
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_KEY.test(key)) out[key] = "[removed]";
    else out[key] = scrub(inner, depth + 1);
  }
  return out;
}

const SECRET_KEY =
  /token|secret|password|cvv|cvc|card_?number|ccno|pan\b|email|phone|name|address|identity|id_?number|ip\b|hash_data|cardholder|holder|payer/i;
