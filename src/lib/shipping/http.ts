import { dig, text, type Fetcher } from "@/lib/payments/http";
import { currencyCodes, type CurrencyCode } from "@/lib/money/currencies";
import { CarrierError } from "./types";

export { dig, text, type Fetcher };

export type CarrierReply = { status: number; ok: boolean; json: unknown };

/**
 * One call to a carrier: 20-second timeout, no caching, the reply parsed as JSON when it is JSON.
 * Network failures and 5xx answers are retryable; 4xx answers come back for the adapter to explain.
 */
export async function carrierCall(
  fetcher: Fetcher,
  carrier: string,
  url: string,
  init: RequestInit,
): Promise<CarrierReply> {
  let response: Response;
  try {
    response = await fetcher(url, {
      ...init,
      cache: "no-store",
      // Labels may take a while; checkout passes its own shorter limit for rates.
      signal: init.signal ?? AbortSignal.timeout(20_000),
    });
  } catch {
    throw new CarrierError(`${carrier} could not be reached`, true);
  }
  const body = await response.text();
  let json: unknown = null;
  if (body) {
    try {
      json = JSON.parse(body);
    } catch {
      json = null;
    }
  }
  if (response.status >= 500)
    throw new CarrierError(`${carrier} answered ${response.status}`, true);
  return { status: response.status, ok: response.ok, json };
}

type Token = { value: string; expiresAt: number };
const tokens = new Map<string, Token>();

/** OAuth tokens are reused until a minute before they expire, per carrier account and mode. */
export async function cachedToken(
  key: string,
  fetchToken: () => Promise<{ value: string; seconds: number }>,
): Promise<string> {
  const held = tokens.get(key);
  if (held && held.expiresAt > Date.now() + 60_000) return held.value;
  const fresh = await fetchToken();
  tokens.set(key, {
    value: fresh.value,
    expiresAt: Date.now() + Math.max(60, fresh.seconds) * 1000,
  });
  return fresh.value;
}

/** For tests: start without remembered tokens. */
export function forgetCarrierTokens(): void {
  tokens.clear();
}

/** 1234 g → 1.234 (kilograms, three decimals at most). Carriers take no less than 0.1 kg. */
export function kilograms(grams: number, minimum = 0.1): number {
  return Math.max(minimum, Math.ceil(grams) / 1000);
}

/** 205 mm → 21 (whole centimetres, rounded up so the box is never declared smaller than it is). */
export function centimetres(mm: number): number {
  return Math.max(1, Math.ceil(mm / 10));
}

export function asCurrency(value: unknown): CurrencyCode | null {
  const code = text(value)?.toUpperCase();
  return code && (currencyCodes as readonly string[]).includes(code)
    ? (code as CurrencyCode)
    : null;
}

/** "2026-12-16T23:59:00" or "20261216" → "2026-12-16"; anything else → null. */
export function isoDate(value: unknown): string | null {
  const raw = text(value)?.trim();
  if (!raw) return null;
  const dashed = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (dashed) return `${dashed[1]}-${dashed[2]}-${dashed[3]}`;
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(raw);
  if (compact) return `${compact[1]}-${compact[2]}-${compact[3]}`;
  return null;
}

/** A list from a field that may hold one object or an array of them. */
export function many(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  return value === undefined || value === null ? [] : [value];
}

export function basicAuth(user: string, password: string): string {
  return `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;
}
