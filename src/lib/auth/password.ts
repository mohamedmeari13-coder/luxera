import {
  randomBytes,
  scrypt,
  timingSafeEqual,
  type ScryptOptions,
} from "node:crypto";
import { commonPasswords } from "./common-passwords";

/*
 * Passwords are stored as scrypt hashes (memory-hard, built into Node), with the settings OWASP lists
 * for scrypt: N = 2^15, r = 8, p = 3. The settings are saved with each hash, so they can be raised
 * later: a hash made with older settings is replaced at the customer's next sign-in.
 *
 * Stored form: scrypt$<log2 N>$<r>$<p>$<salt>$<key>, salt and key in base64.
 */
const CURRENT = { logN: 15, r: 8, p: 3, keyLength: 32 };

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

function derive(
  password: string,
  salt: Buffer,
  logN: number,
  r: number,
  p: number,
  keyLength: number,
): Promise<Buffer> {
  const N = 2 ** logN;
  const options: ScryptOptions = { N, r, p, maxmem: 256 * N * r };
  return new Promise((resolve, reject) =>
    scrypt(
      password.normalize("NFKC"),
      salt,
      keyLength,
      options,
      (error, key) => (error ? reject(error) : resolve(key)),
    ),
  );
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const { logN, r, p, keyLength } = CURRENT;
  const key = await derive(password, salt, logN, r, p, keyLength);
  return [
    "scrypt",
    logN,
    r,
    p,
    salt.toString("base64"),
    key.toString("base64"),
  ].join("$");
}

function parse(stored: string) {
  const [kind, logN, r, p, salt, key] = stored.split("$");
  if (kind !== "scrypt" || !salt || !key) return null;
  const numbers = [logN, r, p].map(Number);
  if (numbers.some((n) => !Number.isInteger(n) || n < 1 || n > 64)) return null;
  return {
    logN: numbers[0]!,
    r: numbers[1]!,
    p: numbers[2]!,
    salt: Buffer.from(salt, "base64"),
    key: Buffer.from(key, "base64"),
  };
}

/** Compares in constant time. A malformed stored value never matches. */
export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const parsed = parse(stored);
  if (!parsed || parsed.key.length === 0) return false;
  const key = await derive(
    password,
    parsed.salt,
    parsed.logN,
    parsed.r,
    parsed.p,
    parsed.key.length,
  );
  return timingSafeEqual(key, parsed.key);
}

/** True when the hash was made with weaker settings than today's. */
export function needsRehash(stored: string): boolean {
  const parsed = parse(stored);
  return (
    !parsed ||
    parsed.logN < CURRENT.logN ||
    parsed.r < CURRENT.r ||
    parsed.p < CURRENT.p
  );
}

let dummy: Promise<string> | undefined;

/**
 * Spends the same time as a real check when the email has no account, so the answer's timing does not
 * tell whether an account exists.
 */
export async function spendPasswordCheck(password: string): Promise<void> {
  dummy ??= hashPassword(newDummySecret());
  await verifyPassword(password, await dummy);
}

function newDummySecret() {
  return randomBytes(18).toString("base64");
}

export type PasswordProblem =
  "tooShort" | "tooLong" | "common" | "containsEmail";

/**
 * The only rules: long enough, not too long to hash, not a well-known password, not the email address.
 * No forced mix of symbols and capitals (NIST 800-63B, OWASP ASVS 5.0).
 */
export function passwordProblem(
  password: string,
  email?: string,
): PasswordProblem | null {
  const length = [...password].length;
  if (length < PASSWORD_MIN) return "tooShort";
  if (length > PASSWORD_MAX) return "tooLong";
  const lower = password.toLowerCase();
  if (commonPasswords.has(lower)) return "common";
  const name = email?.split("@")[0]?.toLowerCase();
  if (name && name.length >= 4 && lower.includes(name)) return "containsEmail";
  if (
    /^(.)\1+$/.test(lower) ||
    /^(?:0123456789|1234567890|abcdefghij|qwertyuiop)/.test(lower)
  )
    return "common";
  return null;
}
