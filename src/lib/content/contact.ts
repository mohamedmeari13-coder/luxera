import { count, desc, eq } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import type { Locale } from "@/i18n/config";
import { isEmail, normalizePhone } from "@/lib/forms";

/*
 * Messages from the Contact page. They are kept for the team to read and answer in the panel
 * (answers go by email from the team's own mailbox); nothing is sent automatically to the visitor.
 */

export type ContactTopic = (typeof s.contactTopics)[number];
export type ContactStatus = (typeof s.contactStatuses)[number];

export const isContactTopic = (value: string): value is ContactTopic =>
  (s.contactTopics as readonly string[]).includes(value);
export const isContactStatus = (value: string): value is ContactStatus =>
  (s.contactStatuses as readonly string[]).includes(value);

export const CONTACT_LIMITS = {
  name: 100,
  email: 254,
  orderNumber: 40,
  message: 4000,
} as const;

export type ContactInput = {
  name: string;
  email: string;
  phone: string;
  orderNumber: string;
  topic: string;
  message: string;
};

export type ContactProblem =
  | "name"
  | "email"
  | "phone"
  | "orderNumber"
  | "topic"
  | "message"
  | "messageLong";

/** Which field is wrong, if any (the page words each one in the visitor's language). */
export function contactProblems(
  input: ContactInput,
): Partial<Record<keyof ContactInput, ContactProblem>> {
  const problems: Partial<Record<keyof ContactInput, ContactProblem>> = {};
  const name = input.name.trim();
  if (!name || name.length > CONTACT_LIMITS.name) problems.name = "name";
  const email = input.email.trim();
  if (!isEmail(email) || email.length > CONTACT_LIMITS.email)
    problems.email = "email";
  if (input.phone.trim() && !normalizePhone(input.phone))
    problems.phone = "phone";
  if (
    input.orderNumber.trim().length > CONTACT_LIMITS.orderNumber ||
    /[^A-Za-z0-9-]/.test(input.orderNumber.trim())
  )
    problems.orderNumber = "orderNumber";
  if (!isContactTopic(input.topic)) problems.topic = "topic";
  const message = input.message.trim();
  if (!message) problems.message = "message";
  else if (message.length > CONTACT_LIMITS.message)
    problems.message = "messageLong";
  return problems;
}

export async function saveContactMessage(
  db: Database,
  input: ContactInput,
  locale: Locale,
  userId: string | null,
): Promise<{ id: string }> {
  if (Object.keys(contactProblems(input)).length > 0)
    throw new Error("Contact message saved with problems");
  const [row] = await db
    .insert(s.contactMessages)
    .values({
      name: input.name.trim(),
      email: input.email.trim().toLowerCase(),
      phone: input.phone.trim() ? normalizePhone(input.phone) : null,
      orderNumber: input.orderNumber.trim().toUpperCase() || null,
      topic: input.topic as ContactTopic,
      message: input.message.replace(/\r\n?/g, "\n").trim(),
      locale,
      userId,
    })
    .returning({ id: s.contactMessages.id });
  return row!;
}

export const CONTACT_PAGE = 30;

export async function listContactMessages(
  db: Database,
  { status, page }: { status: ContactStatus; page: number },
) {
  const [rows, counts] = await Promise.all([
    db
      .select()
      .from(s.contactMessages)
      .where(eq(s.contactMessages.status, status))
      .orderBy(desc(s.contactMessages.createdAt))
      .limit(CONTACT_PAGE + 1)
      .offset((page - 1) * CONTACT_PAGE),
    db
      .select({ status: s.contactMessages.status, n: count() })
      .from(s.contactMessages)
      .groupBy(s.contactMessages.status),
  ]);
  return {
    rows: rows.slice(0, CONTACT_PAGE),
    more: rows.length > CONTACT_PAGE,
    counts: Object.fromEntries(
      s.contactStatuses.map((code) => [
        code,
        counts.find((row) => row.status === code)?.n ?? 0,
      ]),
    ) as Record<ContactStatus, number>,
  };
}

export async function newContactCount(db: Database): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(s.contactMessages)
    .where(eq(s.contactMessages.status, "new"));
  return row?.n ?? 0;
}

export async function setContactStatus(
  db: Database,
  id: string,
  status: ContactStatus,
  staffId: string,
) {
  const [row] = await db
    .update(s.contactMessages)
    .set({
      status,
      handledByUserId: status === "new" ? null : staffId,
      handledAt: status === "new" ? null : new Date(),
    })
    .where(eq(s.contactMessages.id, id))
    .returning({ id: s.contactMessages.id });
  return row ?? null;
}
