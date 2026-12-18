import {
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";

/*
 * Time-based one-time codes (RFC 6238), the six digits an authenticator app shows: HMAC-SHA1, a new
 * code every 30 seconds. A code from the step before or after is accepted too (phone clocks drift),
 * and a step already used is refused, so a code seen over a shoulder cannot be used again.
 */

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const STEP_SECONDS = 30;
/** The encryption purpose of authenticator secrets: one key for staff and customers alike. */
export const TOTP_PURPOSE = "totp";

export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer | null {
  const clean = text.replace(/[\s=-]/g, "").toUpperCase();
  if (!/^[A-Z2-7]+$/.test(clean)) return null;
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    value = (value << 5) | ALPHABET.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A new secret: 20 random bytes, written in base32 for the authenticator app. */
export function newTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

export function stepAt(time: number): number {
  return Math.floor(time / 1000 / STEP_SECONDS);
}

export function totpCode(secret: string, step: number): string {
  const key = base32Decode(secret);
  if (!key) throw new Error("not a base32 secret");
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", key).update(counter).digest();
  const offset = mac[mac.length - 1]! & 15;
  const number = (mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(number).padStart(6, "0");
}

/**
 * The step the code belongs to, or null. `lastUsedStep` is the newest step already accepted for
 * this person: that step and older ones are refused.
 */
export function verifyTotp(
  secret: string,
  input: string,
  now: number,
  lastUsedStep: number | null,
): number | null {
  const code = input.replace(/\s/g, "");
  if (!/^\d{6}$/.test(code)) return null;
  const current = stepAt(now);
  for (const step of [current - 1, current, current + 1]) {
    if (lastUsedStep !== null && step <= lastUsedStep) continue;
    const expected = Buffer.from(totpCode(secret, step));
    if (timingSafeEqual(expected, Buffer.from(code))) return step;
  }
  return null;
}

/** What the QR code holds: the app adds an entry named after the store and the staff email. */
export function otpauthUri(
  issuer: string,
  account: string,
  secret: string,
): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const query = new URLSearchParams({
    secret,
    issuer,
    algorithm: "SHA1",
    digits: "6",
    period: String(STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}

/** Ten backup codes such as "k7q2-9fwx", each usable once when the phone is not at hand. */
export function newBackupCodes(count = 10): string[] {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  return Array.from({ length: count }, () => {
    const chars = Array.from(
      { length: 8 },
      () => alphabet[randomInt(alphabet.length)],
    );
    return `${chars.slice(0, 4).join("")}-${chars.slice(4).join("")}`;
  });
}

export function normalizeBackupCode(input: string): string | null {
  const clean = input.trim().toLowerCase().replace(/\s/g, "");
  const match = /^([a-z0-9]{4})-?([a-z0-9]{4})$/.exec(clean);
  return match ? `${match[1]}-${match[2]}` : null;
}
