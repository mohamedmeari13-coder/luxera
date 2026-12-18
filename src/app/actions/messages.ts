"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { isLocale, type Locale } from "@/i18n/config";
import { fill, getDictionary } from "@/i18n/dictionaries";
import { auditCustomer } from "@/lib/audit";
import { getSession } from "@/lib/auth/session";
import { field, isEmail, type FormState } from "@/lib/forms";
import {
  confirmSubscription,
  ConsentRefused,
  preferencesOf,
  setMarketing,
  subscribe,
  unsubscribe,
  unsubscribeTargetValid,
} from "@/lib/messages/consent";
import { enqueue } from "@/lib/messages/outbox";
import { confirmPhoneCode, startPhoneCheck } from "@/lib/messages/phone";
import {
  channelsAvailable,
  currentDelivery,
  sendQueued,
} from "@/lib/messages/service";
import type { Channel } from "@/lib/messages/templates";
import { countAttempt } from "@/lib/security/rate-limit";
import { botCheckPassed } from "@/lib/security/bot-check";
import { requestMeta } from "@/lib/security/request";
import { sha256 } from "@/lib/security/tokens";

/*
 * The customer's message choices, phone confirmation, newsletter sign-up, its confirmation and
 * unsubscribing. Every yes is recorded with its time, source and wording (src/lib/messages/consent.ts).
 */

function formLocale(formData: FormData): Locale {
  const value = formData.get("locale");
  return typeof value === "string" && isLocale(value) ? value : "en";
}

const t = (locale: Locale) => getDictionary(locale).messages;

async function signedIn(locale: Locale) {
  const session = await getSession();
  if (!session) redirect(`/${locale}/account/sign-in`);
  return session.customer;
}

export async function saveOffers(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const customer = await signedIn(locale);
  const db = await getDb();
  const current = await preferencesOf(db, customer.id);
  if (!current) redirect(`/${locale}/account/sign-in`);
  const wanted: Record<Channel, boolean> = {
    email: formData.get("email") === "on",
    sms: formData.get("sms") === "on",
    whatsapp: formData.get("whatsapp") === "on",
  };
  const now: Record<Channel, boolean> = {
    email: current.email.marketing,
    sms: current.sms,
    whatsapp: current.whatsapp,
  };
  const fields: Record<string, string> = {};
  for (const channel of ["email", "sms", "whatsapp"] as const) {
    if (wanted[channel] === now[channel]) continue;
    try {
      await setMarketing(db, {
        userId: customer.id,
        channel,
        enabled: wanted[channel],
        source: "account",
      });
    } catch (error) {
      if (!(error instanceof ConsentRefused)) throw error;
      fields[channel] =
        channel === "email"
          ? t(locale).offersNeedEmail
          : t(locale).offersNeedPhone;
    }
  }
  refresh();
  if (Object.keys(fields).length > 0)
    return {
      status: "error",
      message: Object.values(fields)[0],
      fields,
    };
  return { status: "done", message: t(locale).offersSaved };
}

export async function sendPhoneCode(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const customer = await signedIn(locale);
  const text = t(locale);
  if (!customer.phone) return { status: "error", message: text.phoneNone };
  const result = await startPhoneCheck(await getDb(), currentDelivery(), {
    userId: customer.id,
    phone: customer.phone,
    locale,
  });
  switch (result) {
    case "sent":
      return {
        status: "done",
        message: fill(text.phoneSent, { phone: customer.phone }),
        flags: { codeSent: true },
      };
    case "limited":
      return { status: "error", message: text.phoneLimited };
    case "unavailable":
      return { status: "error", message: text.phoneUnavailable };
    case "invalid":
    case "failed":
      return { status: "error", message: text.phoneFailed };
  }
}

export async function confirmPhone(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const customer = await signedIn(locale);
  const text = t(locale);
  const db = await getDb();
  const result = await confirmPhoneCode(db, {
    userId: customer.id,
    code: field(formData, "code"),
  });
  if (result === "confirmed") {
    await auditCustomer(db, {
      action: "customer.phone_confirmed",
      userId: customer.id,
      meta: await requestMeta(),
    });
    refresh();
    return { status: "done", message: text.phoneDone };
  }
  return {
    status: "error",
    message: result === "wrong" ? text.phoneWrong : text.phoneExpired,
    fields: { code: result === "wrong" ? text.phoneWrong : text.phoneExpired },
    flags: { codeSent: result === "wrong" },
  };
}

/** The footer form. Its answer is the same whatever the address, so it reveals nothing. */
export async function subscribeNewsletter(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const text = t(locale);
  const email = field(formData, "email").toLowerCase();
  // A field people never see: a form filled in by a robot fills it in too.
  if (field(formData, "website"))
    return { status: "done", message: fill(text.newsletterSent, { email }) };
  if (!isEmail(email))
    return {
      status: "error",
      message: text.newsletterInvalid,
      fields: { email: text.newsletterInvalid },
      values: { email },
    };
  if (!channelsAvailable().email)
    return { status: "error", message: text.newsletterUnavailable };
  const db = await getDb();
  const meta = await requestMeta();
  const byIp = await countAttempt(
    db,
    `newsletter:ip:${sha256(meta.ip ?? "unknown")}`,
    10,
    60 * 60,
  );
  if (byIp.allowed && !(await botCheckPassed(formData, "newsletter", meta.ip)))
    return {
      status: "error",
      message: getDictionary(locale).forms.botCheckFailed,
      values: { email },
    };
  const byEmail = await countAttempt(
    db,
    `newsletter:email:${sha256(email)}`,
    3,
    60 * 60,
  );
  if (byIp.allowed && byEmail.allowed) {
    const session = await getSession();
    const result = await subscribe(db, {
      email,
      locale,
      source: field(formData, "source").slice(0, 40) || "footer",
      userId: session?.customer.email === email ? session.customer.id : null,
    });
    if (result.sendConfirmation) {
      const id = await enqueue(db, {
        template: "newsletterConfirm",
        channel: "email",
        recipient: email,
        locale,
        userId: session?.customer.email === email ? session.customer.id : null,
        refs: { subscriptionId: result.id },
        dedupeKey: `newsletter:${result.id}:${result.requestedAt.getTime()}`,
      });
      await sendQueued(db, [id]);
    }
  }
  return { status: "done", message: fill(text.newsletterSent, { email }) };
}

export async function confirmNewsletter(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const text = t(locale);
  const result = await confirmSubscription(
    await getDb(),
    field(formData, "s"),
    field(formData, "k"),
  );
  const message = {
    confirmed: text.confirmDone,
    already: text.confirmAlready,
    expired: text.confirmExpired,
    invalid: text.confirmInvalid,
  }[result];
  return {
    status: result === "confirmed" || result === "already" ? "done" : "error",
    message,
  };
}

export async function unsubscribeFromLink(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const text = t(locale);
  const who = field(formData, "t");
  if (!unsubscribeTargetValid(who, field(formData, "k")))
    return { status: "error", message: text.unsubscribeInvalid };
  const found = await unsubscribe(await getDb(), who);
  // A bag reminder's link stops only that bag's reminder.
  const done = who.startsWith("c:")
    ? getDictionary(locale).bagReturn.stopped
    : text.unsubscribeDone;
  return found
    ? { status: "done", message: done }
    : { status: "error", message: text.unsubscribeInvalid };
}
