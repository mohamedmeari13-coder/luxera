import { createHash, randomBytes } from "node:crypto";

/** A random secret for a cookie or a one-time link: 32 bytes, URL-safe. */
export function newToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/** What the database keeps instead of a secret, so a copy of the database cannot be used to sign in. */
export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
