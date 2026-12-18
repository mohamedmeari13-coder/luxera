import { createHmac } from "node:crypto";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** The 30-second step an authenticator app is on. */
export function currentStep(now = Date.now()): number {
  return Math.floor(now / 30_000);
}

/** The 6-digit code an authenticator app shows for a key (RFC 6238: SHA-1, 30-second steps). */
export function totp(key: string, step = currentStep()): string {
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of key.replace(/\s+/g, "").toUpperCase()) {
    const index = ALPHABET.indexOf(char);
    if (index < 0) throw new Error("The key is not base32.");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", Buffer.from(bytes)).update(counter).digest();
  const offset = mac[mac.length - 1]! & 15;
  const number = (mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(number).padStart(6, "0");
}

/** Waits for the app's next code, for a sign-in right after another one used this step's. */
export async function nextStep(after: number): Promise<number> {
  while (currentStep() <= after)
    await new Promise((resolve) => setTimeout(resolve, 500));
  return currentStep();
}
