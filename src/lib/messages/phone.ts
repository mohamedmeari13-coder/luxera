import { randomInt } from "node:crypto";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import type { Locale } from "@/i18n/config";
import { countAttempt } from "@/lib/security/rate-limit";
import { sha256 } from "@/lib/security/tokens";
import { signValue } from "@/lib/staff/secrets";
import { sendDirect, type Delivery } from "./outbox";

/*
 * Confirming a phone number with a six-digit code by SMS, before the number may receive marketing
 * by SMS or WhatsApp. A code works for 10 minutes and five tries; at most three codes go out per
 * quarter of an hour. Only a keyed hash of the code is kept.
 */

const CODE_MINUTES = 10;
const MAX_TRIES = 5;

const codeHash = (userId: string, phone: string, code: string) =>
  signValue("phone-code", `${userId}:${phone}:${code}`);

export const E164 = /^\+[1-9][0-9]{6,14}$/;

export type StartResult =
  "sent" | "unavailable" | "failed" | "limited" | "invalid";

export async function startPhoneCheck(
  db: Database,
  delivery: Delivery,
  input: { userId: string; phone: string; locale: Locale },
): Promise<StartResult> {
  const phone = input.phone.replace(/[\s()-]/g, "");
  if (!E164.test(phone)) return "invalid";
  const limit = await countAttempt(
    db,
    `phone-code:${sha256(input.userId)}`,
    3,
    15 * 60,
  );
  if (!limit.allowed) return "limited";
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const sent = await sendDirect(db, delivery, {
    template: "phoneCode",
    channel: "sms",
    recipient: phone,
    locale: input.locale,
    userId: input.userId,
    data: { code },
  });
  if (sent !== "sent") return sent;
  // Earlier codes stop working once a new one is sent.
  await db
    .update(s.phoneCodes)
    .set({ usedAt: new Date() })
    .where(
      and(eq(s.phoneCodes.userId, input.userId), isNull(s.phoneCodes.usedAt)),
    );
  await db.insert(s.phoneCodes).values({
    userId: input.userId,
    phone,
    codeHash: codeHash(input.userId, phone, code),
    expiresAt: new Date(Date.now() + CODE_MINUTES * 60_000),
  });
  return "sent";
}

export type ConfirmPhoneResult = "confirmed" | "wrong" | "expired";

export async function confirmPhoneCode(
  db: Database,
  input: { userId: string; code: string },
): Promise<ConfirmPhoneResult> {
  const [row] = await db
    .select()
    .from(s.phoneCodes)
    .where(
      and(
        eq(s.phoneCodes.userId, input.userId),
        isNull(s.phoneCodes.usedAt),
        gt(s.phoneCodes.expiresAt, new Date()),
      ),
    )
    .orderBy(desc(s.phoneCodes.createdAt))
    .limit(1);
  if (!row || row.attempts >= MAX_TRIES) return "expired";
  const code = input.code.replace(/\s/g, "");
  if (
    !/^\d{6}$/.test(code) ||
    codeHash(input.userId, row.phone, code) !== row.codeHash
  ) {
    await db
      .update(s.phoneCodes)
      .set({ attempts: row.attempts + 1 })
      .where(eq(s.phoneCodes.id, row.id));
    return row.attempts + 1 >= MAX_TRIES ? "expired" : "wrong";
  }
  const now = new Date();
  await db
    .update(s.phoneCodes)
    .set({ usedAt: now })
    .where(eq(s.phoneCodes.id, row.id));
  await db
    .insert(s.customerProfiles)
    .values({ userId: input.userId, phone: row.phone, phoneVerifiedAt: now })
    .onConflictDoUpdate({
      target: s.customerProfiles.userId,
      set: { phone: row.phone, phoneVerifiedAt: now, updatedAt: now },
    });
  return "confirmed";
}
