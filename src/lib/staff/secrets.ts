import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/*
 * Encryption for secrets the store must read back (authenticator secrets). AES-256-GCM with a key
 * derived from AUTH_SECRET for one purpose, so the same server secret never encrypts two kinds of
 * thing with the same key. A deployed site must set AUTH_SECRET (src/lib/env.ts checks); a developer
 * machine gets a random one kept in .data/auth-secret, and tests one that lives only in memory.
 */

let fallback: string | undefined;

function serverSecret(): string {
  const configured = process.env.AUTH_SECRET;
  if (configured && configured.length >= 32) return configured;
  const appEnv = process.env.APP_ENV ?? "local";
  if (appEnv === "production" || appEnv === "staging")
    throw new Error("AUTH_SECRET is required when deployed");
  if (fallback) return fallback;
  if (process.env.NODE_ENV === "test" || appEnv === "test") {
    fallback = randomBytes(32).toString("base64url");
    return fallback;
  }
  const file = path.join(process.cwd(), ".data", "auth-secret");
  if (existsSync(file)) {
    fallback = readFileSync(file, "utf8").trim();
  } else {
    mkdirSync(path.dirname(file), { recursive: true });
    fallback = randomBytes(32).toString("base64url");
    writeFileSync(file, fallback, { mode: 0o600 });
  }
  return fallback;
}

function keyFor(purpose: string): Buffer {
  return Buffer.from(
    hkdfSync("sha256", serverSecret(), "luxera", `luxera:${purpose}`, 32),
  );
}

/** "v1.<iv>.<tag>.<ciphertext>", all base64url. */
export function encryptSecret(purpose: string, plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFor(purpose), iv);
  cipher.setAAD(Buffer.from(purpose));
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [
    "v1",
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    data.toString("base64url"),
  ].join(".");
}

/** The plain text, or null when the payload was changed or made with another key. */
export function decryptSecret(purpose: string, payload: string): string | null {
  const [version, iv, tag, data] = payload.split(".");
  if (version !== "v1" || !iv || !tag || data === undefined) return null;
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      keyFor(purpose),
      Buffer.from(iv, "base64url"),
    );
    decipher.setAAD(Buffer.from(purpose));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(data, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

/**
 * A signature for a value the store hands out in a link and must recognise later without storing
 * it (unsubscribe and confirmation links): HMAC-SHA256 with a key kept for that one purpose.
 */
export function signValue(purpose: string, value: string): string {
  return createHmac("sha256", keyFor(`sign:${purpose}`))
    .update(value, "utf8")
    .digest("base64url")
    .slice(0, 32);
}

export function signatureValid(
  purpose: string,
  value: string,
  given: string | null | undefined,
): boolean {
  if (!given) return false;
  const expected = Buffer.from(signValue(purpose, value));
  const actual = Buffer.from(given);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
