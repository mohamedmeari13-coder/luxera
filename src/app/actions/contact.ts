"use server";

import { getDb } from "@/db";
import { isLocale, type Locale } from "@/i18n/config";
import { fill, getDictionary } from "@/i18n/dictionaries";
import { getSession } from "@/lib/auth/session";
import {
  contactProblems,
  saveContactMessage,
  type ContactInput,
} from "@/lib/content/contact";
import { field, type FormState } from "@/lib/forms";
import { countAttempt } from "@/lib/security/rate-limit";
import { botCheckPassed } from "@/lib/security/bot-check";
import { requestMeta } from "@/lib/security/request";
import { sha256 } from "@/lib/security/tokens";

/** The Contact page's form: the message is kept for the team, who answer by email. */
export async function sendContactMessage(
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  const raw = formData.get("locale");
  const locale: Locale = typeof raw === "string" && isLocale(raw) ? raw : "en";
  const t = getDictionary(locale).content;
  const input: ContactInput = {
    name: field(formData, "name"),
    email: field(formData, "email"),
    phone: field(formData, "phone"),
    orderNumber: field(formData, "orderNumber"),
    topic: field(formData, "topic"),
    message: String(formData.get("message") ?? ""),
  };
  const values = { ...input };
  const sent: FormState = {
    status: "done",
    message: fill(t.contactSent, {
      name: input.name.trim(),
      email: input.email.trim(),
    }),
  };
  // A field people never see: a form filled in by a robot fills it in too.
  if (field(formData, "website")) return sent;
  const problems = contactProblems(input);
  if (Object.keys(problems).length > 0)
    return {
      status: "error",
      message: t.contactCheck,
      fields: Object.fromEntries(
        Object.entries(problems).map(([name, problem]) => [
          name,
          t.contactErrors[problem],
        ]),
      ),
      values,
    };
  const db = await getDb();
  const meta = await requestMeta();
  const byIp = await countAttempt(
    db,
    `contact:ip:${sha256(meta.ip ?? "unknown")}`,
    5,
    60 * 60,
  );
  if (byIp.allowed && !(await botCheckPassed(formData, "contact", meta.ip)))
    return {
      status: "error",
      message: getDictionary(locale).forms.botCheckFailed,
      values,
    };
  const byEmail = await countAttempt(
    db,
    `contact:email:${sha256(input.email.trim().toLowerCase())}`,
    5,
    60 * 60,
  );
  if (!byIp.allowed || !byEmail.allowed)
    return { status: "error", message: t.contactTooMany, values };
  const session = await getSession();
  await saveContactMessage(db, input, locale, session?.customer.id ?? null);
  return sent;
}
