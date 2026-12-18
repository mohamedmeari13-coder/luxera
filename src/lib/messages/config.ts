/*
 * Which message services this server can use, read from its settings only (.env.local on a
 * developer machine, the host's settings when deployed). Nothing here is ever sent to a browser.
 *
 * - Email: any email service that offers SMTP (most do: the store is not tied to one company).
 * - SMS: Twilio.
 * - WhatsApp: Meta's WhatsApp Business Platform (Cloud API), with message templates Meta approved.
 *
 * TEST and LIVE: only a production server (APP_ENV=production) messages everyone. Anywhere else a
 * connected service only reaches the addresses and numbers in MESSAGES_TEST_RECIPIENTS; on a
 * developer machine everything else lands in the local outbox, on staging it is held back.
 */

export type Source = Record<string, string | undefined>;

const value = (source: Source, name: string) => {
  const text = source[name]?.trim();
  return text ? text : undefined;
};

export type SmtpSettings = {
  host: string;
  port: number;
  /** Port 465 speaks TLS from the start; other ports upgrade with STARTTLS. */
  secure: boolean;
  user?: string;
  password?: string;
  /** "LUXÉRA <hello@example.com>" */
  from: string;
  replyTo?: string;
};

export const smtpVariables = [
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_USER",
  "SMTP_PASSWORD",
  "EMAIL_FROM",
] as const;

export function smtpSettings(source: Source = process.env): {
  settings: SmtpSettings | null;
  missing: string[];
} {
  const host = value(source, "SMTP_HOST");
  const from = value(source, "EMAIL_FROM");
  const user = value(source, "SMTP_USER");
  const password = value(source, "SMTP_PASSWORD");
  const port = Number(value(source, "SMTP_PORT") ?? 587);
  const missing = [
    ...(host ? [] : ["SMTP_HOST"]),
    ...(from ? [] : ["EMAIL_FROM"]),
    // A user without a password (or the reverse) is a typing slip, not an open relay.
    ...(user && !password ? ["SMTP_PASSWORD"] : []),
    ...(password && !user ? ["SMTP_USER"] : []),
    ...(Number.isInteger(port) && port > 0 && port < 65536
      ? []
      : ["SMTP_PORT"]),
  ];
  if (missing.length > 0 || !host || !from)
    return {
      settings: null,
      missing: missing.length ? missing : ["SMTP_HOST"],
    };
  return {
    settings: {
      host,
      port,
      secure: port === 465,
      user,
      password,
      from,
      replyTo: value(source, "EMAIL_REPLY_TO"),
    },
    missing: [],
  };
}

export type TwilioSettings = {
  accountSid: string;
  authToken: string;
  /** A phone number in +972… form, or a sender name where the country allows one. */
  from?: string;
  messagingServiceSid?: string;
};

export function twilioSettings(source: Source = process.env): {
  settings: TwilioSettings | null;
  missing: string[];
} {
  const accountSid = value(source, "TWILIO_ACCOUNT_SID");
  const authToken = value(source, "TWILIO_AUTH_TOKEN");
  const from = value(source, "TWILIO_FROM");
  const messagingServiceSid = value(source, "TWILIO_MESSAGING_SERVICE_SID");
  const missing = [
    ...(accountSid ? [] : ["TWILIO_ACCOUNT_SID"]),
    ...(authToken ? [] : ["TWILIO_AUTH_TOKEN"]),
    ...(from || messagingServiceSid ? [] : ["TWILIO_FROM"]),
  ];
  if (!accountSid || !authToken || (!from && !messagingServiceSid))
    return { settings: null, missing };
  return {
    settings: { accountSid, authToken, from, messagingServiceSid },
    missing: [],
  };
}

export const DEFAULT_WHATSAPP_VERSION = "v23.0";

export type WhatsappSettings = {
  token: string;
  phoneNumberId: string;
  /** Signs Meta's delivery reports. Without it, reports are refused. */
  appSecret?: string;
  /** The word Meta repeats back when the reports address is registered. */
  verifyToken?: string;
  version: string;
};

export function whatsappSettings(source: Source = process.env): {
  settings: WhatsappSettings | null;
  missing: string[];
} {
  const token = value(source, "WHATSAPP_ACCESS_TOKEN");
  const phoneNumberId = value(source, "WHATSAPP_PHONE_NUMBER_ID");
  const missing = [
    ...(token ? [] : ["WHATSAPP_ACCESS_TOKEN"]),
    ...(phoneNumberId ? [] : ["WHATSAPP_PHONE_NUMBER_ID"]),
  ];
  if (!token || !phoneNumberId) return { settings: null, missing };
  const version =
    value(source, "WHATSAPP_API_VERSION") ?? DEFAULT_WHATSAPP_VERSION;
  return {
    settings: {
      token,
      phoneNumberId,
      appSecret: value(source, "WHATSAPP_APP_SECRET"),
      verifyToken: value(source, "WHATSAPP_VERIFY_TOKEN"),
      version: /^v\d+\.\d+$/.test(version) ? version : DEFAULT_WHATSAPP_VERSION,
    },
    missing: [],
  };
}

export type AppEnv = "local" | "test" | "staging" | "production";

export function appEnv(source: Source = process.env): AppEnv {
  const env = value(source, "APP_ENV");
  return env === "test" || env === "staging" || env === "production"
    ? env
    : "local";
}

/** Emails in lower case and numbers in +972… form, as the outbox stores them. */
export function normalizeRecipient(recipient: string): string {
  const text = recipient.trim();
  return text.includes("@") ? text.toLowerCase() : text.replace(/[\s()-]/g, "");
}

/** Who a non-production server may really message. Empty: nobody. */
export function testRecipients(source: Source = process.env): Set<string> {
  return new Set(
    (value(source, "MESSAGES_TEST_RECIPIENTS") ?? "")
      .split(/[,;\n]+/)
      .map((entry) => entry.trim())
      .filter(Boolean)
      .map(normalizeRecipient),
  );
}
