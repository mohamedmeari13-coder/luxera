import { createHmac, timingSafeEqual } from "node:crypto";
import nodemailer from "nodemailer";
import type { SmtpSettings, TwilioSettings, WhatsappSettings } from "./config";

/*
 * The services that carry messages, all behind one shape: give it a message, get back whether it
 * went. A failure says whether trying again could help, so the outbox knows to retry later or stop.
 * Error text is kept short and never contains the message itself.
 */

export type EmailOut = {
  channel: "email";
  to: string;
  subject: string;
  html: string;
  text: string;
  /** For marketing: the one-click unsubscribe address (RFC 8058). */
  unsubscribeUrl?: string;
};
export type SmsOut = { channel: "sms"; to: string; text: string };
export type WhatsappOut = {
  channel: "whatsapp";
  to: string;
  template: string;
  /** Meta's language code for the approved template: "he", "ar" or "en". */
  language: string;
  params: string[];
};
export type Outgoing = EmailOut | SmsOut | WhatsappOut;

export type SendResult =
  { ok: true; id?: string } | { ok: false; permanent: boolean; error: string };

export type Transport = (message: Outgoing) => Promise<SendResult>;

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

const TIMEOUT_MS = 15_000;

/** Short, single-line error text for the message log. */
export function describe(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.replace(/\s+/g, " ").slice(0, 300);
}

/* ---------------------------------------------------------------------------------- email -- */

type Mailer = {
  sendMail: (mail: Record<string, unknown>) => Promise<{ messageId?: string }>;
};

export function smtpTransport(
  settings: SmtpSettings,
  mailer: Mailer = nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.secure,
    requireTLS: !settings.secure,
    auth: settings.user
      ? { user: settings.user, pass: settings.password }
      : undefined,
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
  }) as unknown as Mailer,
): Transport {
  return async (message) => {
    if (message.channel !== "email")
      return { ok: false, permanent: true, error: "not an email" };
    try {
      const sent = await mailer.sendMail({
        from: settings.from,
        replyTo: settings.replyTo,
        to: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text,
        headers: message.unsubscribeUrl
          ? {
              "List-Unsubscribe": `<${message.unsubscribeUrl}>`,
              "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            }
          : undefined,
      });
      return { ok: true, id: sent.messageId };
    } catch (error) {
      // SMTP 5xx answers are final (unknown mailbox, refused); 4xx and network trouble are not.
      const code = Number(
        (error as { responseCode?: number }).responseCode ?? 0,
      );
      return {
        ok: false,
        permanent: code >= 500 && code < 600,
        error: `SMTP ${code || ""} ${describe(error)}`.replace(/\s+/g, " "),
      };
    }
  };
}

/* ------------------------------------------------------------------------------------ SMS -- */

const TWILIO_API = "https://api.twilio.com/2010-04-01";

export function twilioTransport(
  settings: TwilioSettings,
  statusCallback: string | null,
  fetcher: FetchLike = fetch,
): Transport {
  return async (message) => {
    if (message.channel !== "sms")
      return { ok: false, permanent: true, error: "not an SMS" };
    const form = new URLSearchParams({ To: message.to, Body: message.text });
    if (settings.messagingServiceSid)
      form.set("MessagingServiceSid", settings.messagingServiceSid);
    else if (settings.from) form.set("From", settings.from);
    if (statusCallback) form.set("StatusCallback", statusCallback);
    try {
      const response = await fetcher(
        `${TWILIO_API}/Accounts/${encodeURIComponent(settings.accountSid)}/Messages.json`,
        {
          method: "POST",
          headers: {
            Authorization: `Basic ${Buffer.from(`${settings.accountSid}:${settings.authToken}`).toString("base64")}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: form.toString(),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
      );
      const body = (await response.json().catch(() => ({}))) as {
        sid?: string;
        code?: number;
        message?: string;
      };
      if (response.ok && body.sid) return { ok: true, id: body.sid };
      return {
        ok: false,
        // Too many requests and server trouble pass; a refused number or text does not.
        permanent:
          response.status >= 400 &&
          response.status < 500 &&
          response.status !== 429,
        error:
          `Twilio ${response.status} ${body.code ?? ""} ${body.message ?? ""}`
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 300),
      };
    } catch (error) {
      return {
        ok: false,
        permanent: false,
        error: `Twilio ${describe(error)}`,
      };
    }
  };
}

/**
 * Twilio signs each report: base64 HMAC-SHA1, keyed with the auth token, of the full address it
 * called followed by every form field, sorted by name, as name then value.
 */
export function twilioSignature(
  authToken: string,
  url: string,
  params: Record<string, string>,
): string {
  const data =
    url +
    Object.keys(params)
      .sort()
      .map((key) => key + params[key])
      .join("");
  return createHmac("sha1", authToken).update(data, "utf8").digest("base64");
}

export function twilioSignatureValid(
  authToken: string,
  url: string,
  params: Record<string, string>,
  given: string | null,
): boolean {
  if (!given) return false;
  const expected = Buffer.from(twilioSignature(authToken, url, params));
  const actual = Buffer.from(given);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/* ------------------------------------------------------------------------------- WhatsApp -- */

/** WhatsApp wants the number without "+" or spaces: 972501234567. */
export function whatsappNumber(phone: string): string {
  return phone.replace(/[^\d]/g, "");
}

export function whatsappTransport(
  settings: WhatsappSettings,
  fetcher: FetchLike = fetch,
): Transport {
  return async (message) => {
    if (message.channel !== "whatsapp")
      return { ok: false, permanent: true, error: "not a WhatsApp message" };
    try {
      const response = await fetcher(
        `https://graph.facebook.com/${settings.version}/${encodeURIComponent(settings.phoneNumberId)}/messages`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${settings.token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: whatsappNumber(message.to),
            type: "template",
            template: {
              name: message.template,
              language: { code: message.language },
              components: message.params.length
                ? [
                    {
                      type: "body",
                      parameters: message.params.map((text) => ({
                        type: "text",
                        text,
                      })),
                    },
                  ]
                : [],
            },
          }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
      );
      const body = (await response.json().catch(() => ({}))) as {
        messages?: Array<{ id?: string }>;
        error?: { code?: number; message?: string };
      };
      const id = body.messages?.[0]?.id;
      if (response.ok && id) return { ok: true, id };
      return {
        ok: false,
        permanent:
          response.status >= 400 &&
          response.status < 500 &&
          response.status !== 429,
        error:
          `WhatsApp ${response.status} ${body.error?.code ?? ""} ${body.error?.message ?? ""}`
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 300),
      };
    } catch (error) {
      return {
        ok: false,
        permanent: false,
        error: `WhatsApp ${describe(error)}`,
      };
    }
  };
}

/** Meta signs each report: "sha256=" and the hex HMAC-SHA256 of the raw body, keyed with the app secret. */
export function metaSignatureValid(
  appSecret: string,
  rawBody: string,
  given: string | null,
): boolean {
  if (!given?.startsWith("sha256=")) return false;
  const expected = Buffer.from(
    `sha256=${createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex")}`,
  );
  const actual = Buffer.from(given);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
