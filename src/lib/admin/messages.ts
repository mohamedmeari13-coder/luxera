import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import type { CampaignContent } from "@/db/schema";
import { isLocale, locales, type Locale } from "@/i18n/config";
import { auditStaff } from "@/lib/audit";
import { isEmail } from "@/lib/forms";
import {
  appEnv,
  normalizeRecipient,
  smtpSettings,
  twilioSettings,
  whatsappSettings,
} from "@/lib/messages/config";
import { E164 } from "@/lib/messages/phone";
import {
  deliverDue,
  enqueue,
  LOCAL_OUTBOX,
  type Delivery,
} from "@/lib/messages/outbox";
import type { Channel } from "@/lib/messages/templates";

/*
 * The panel's side of messaging: which services are connected, a test send, campaigns to people who
 * agreed to marketing, and the newsletter list. Consent itself lives in lib/messages/consent.ts.
 */

export class MessagingRefused extends Error {
  override name = "MessagingRefused";
  /** The form field the refusal is about, when there is one. */
  constructor(
    message: string,
    readonly field?: string,
  ) {
    super(message);
  }
}

type Source = Record<string, string | undefined>;

export const channelNames: Record<Channel, string> = {
  email: "Email",
  sms: "SMS",
  whatsapp: "WhatsApp",
};

export type ChannelStatus = {
  channel: Channel;
  /** connected: a real service; local: the local outbox; missing: some keys are not set. */
  state: "connected" | "local" | "missing" | "off";
  service: string;
  missing: string[];
};

/** Each channel's connection, from the server settings. Never shows a key, only its name. */
export function channelStatus(source: Source = process.env): ChannelStatus[] {
  const local = ["local", "test"].includes(appEnv(source));
  // A channel counts as started once any of its own settings is filled in.
  const started = (prefix: RegExp) =>
    Object.entries(source).some(([key, value]) => prefix.test(key) && value);
  const one = (
    channel: Channel,
    service: string,
    found: { settings: unknown; missing: string[] },
    prefix: RegExp,
  ): ChannelStatus => ({
    channel,
    service,
    missing: found.missing,
    state: found.settings
      ? "connected"
      : local
        ? "local"
        : started(prefix)
          ? "missing"
          : "off",
  });
  return [
    one("email", "SMTP", smtpSettings(source), /^(SMTP_|EMAIL_FROM$)/),
    one("sms", "Twilio", twilioSettings(source), /^TWILIO_/),
    one(
      "whatsapp",
      "WhatsApp Cloud API (Meta)",
      whatsappSettings(source),
      /^WHATSAPP_(ACCESS_TOKEN|PHONE_NUMBER_ID)$/,
    ),
  ];
}

/** Sends the panel's test message to one address or number and says plainly what happened. */
export async function sendTest(
  db: Database,
  delivery: Delivery,
  input: { channel: Channel; recipient: string; staffId: string },
): Promise<string> {
  const recipient = normalizeRecipient(input.recipient);
  if (input.channel === "email" ? !isEmail(recipient) : !E164.test(recipient))
    throw new MessagingRefused(
      input.channel === "email"
        ? "Enter an email address."
        : "Enter the number with its country code, for example +972 50 123 4567.",
      "recipient",
    );
  const id = await enqueue(db, {
    template: "test",
    channel: input.channel,
    recipient,
    locale: "en",
    refs: {},
  });
  if (!id) throw new MessagingRefused("The test could not be queued.");
  await deliverDue(db, delivery, { ids: [id], limit: 1 });
  await auditStaff(db, {
    action: "messages.test_sent",
    actorUserId: input.staffId,
    entityType: "notification",
    entityId: id,
    after: { channel: input.channel },
  });
  const [row] = await db
    .select()
    .from(s.notifications)
    .where(eq(s.notifications.id, id));
  const name = channelNames[input.channel];
  switch (row?.status) {
    case "sent":
    case "delivered":
    case "read":
      return row.provider === LOCAL_OUTBOX
        ? `Kept in the local outbox: this computer sends nothing out. Open /en/dev/outbox to see it.`
        : `Handed to the ${name} service for ${recipient}. Check that it arrived.`;
    case "cancelled":
      throw new MessagingRefused(
        `Not sent: ${row.lastError ?? "this server holds messages."}`,
      );
    case "queued":
      throw new MessagingRefused(
        `The ${name} service did not take it (${row.lastError ?? "no answer"}). It will be tried again in a minute; see the message log.`,
      );
    default:
      throw new MessagingRefused(
        `Not sent: ${row?.lastError ?? "unknown error"}.`,
      );
  }
}

// ---------------------------------------------------------------- campaigns

export const CAMPAIGN_PAGE = 30;

export type CampaignInput = {
  name: string;
  channel: Channel;
  content: CampaignContent;
};

const TEMPLATE_NAME = /^[a-z0-9_]{1,512}$/;
const WEB_URL = /^https?:\/\/\S+$/i;

/** Checks a campaign before it is saved. Returns the field errors, empty when it is fine. */
export function checkCampaign(input: CampaignInput): Record<string, string> {
  const errors: Record<string, string> = {};
  const name = input.name.trim();
  if (!name) errors.name = "Give the campaign a name (only staff see it).";
  else if (name.length > 120)
    errors.name = "Keep the name under 120 characters.";
  if (input.channel === "email") {
    const versions = Object.entries(input.content.email ?? {});
    if (versions.length === 0)
      errors.content = "Write the email in at least one language.";
    for (const [locale, mail] of versions) {
      if (!mail) continue;
      if (!mail.subject.trim())
        errors[`subject_${locale}`] = "Write a subject for this language.";
      else if (mail.subject.length > 150)
        errors[`subject_${locale}`] = "Keep the subject under 150 characters.";
      if (!mail.body.trim())
        errors[`body_${locale}`] = "Write the message for this language.";
      else if (mail.body.length > 5000)
        errors[`body_${locale}`] = "Keep the message under 5,000 characters.";
      if (Boolean(mail.buttonLabel) !== Boolean(mail.buttonUrl))
        errors[`button_${locale}`] =
          "Give the button both its words and its address, or neither.";
      else if (mail.buttonUrl && !WEB_URL.test(mail.buttonUrl))
        errors[`button_${locale}`] =
          "The button's address must start with https://";
    }
  } else if (input.channel === "sms") {
    const versions = Object.entries(input.content.sms ?? {});
    if (versions.length === 0)
      errors.content = "Write the text in at least one language.";
    for (const [locale, text] of versions)
      if (text && text.length > 480)
        errors[`sms_${locale}`] =
          "Keep it under 480 characters (three text messages).";
  } else if (!TEMPLATE_NAME.test(input.content.whatsappTemplate ?? ""))
    errors.whatsappTemplate =
      "Enter the template's name as Meta shows it: small letters, numbers and _.";
  return errors;
}

export async function saveCampaign(
  db: Database,
  id: string | null,
  input: CampaignInput,
  staffId: string,
): Promise<string> {
  const errors = checkCampaign(input);
  if (Object.keys(errors).length > 0)
    throw new MessagingRefused(Object.values(errors)[0]!);
  if (id) {
    const updated = await db
      .update(s.marketingCampaigns)
      .set({
        name: input.name.trim(),
        channel: input.channel,
        content: input.content,
      })
      .where(
        and(
          eq(s.marketingCampaigns.id, id),
          eq(s.marketingCampaigns.status, "draft"),
        ),
      )
      .returning({ id: s.marketingCampaigns.id });
    if (updated.length === 0)
      throw new MessagingRefused("Only a draft can be changed.");
  } else {
    const [created] = await db
      .insert(s.marketingCampaigns)
      .values({
        name: input.name.trim(),
        channel: input.channel,
        content: input.content,
        createdByUserId: staffId,
      })
      .returning({ id: s.marketingCampaigns.id });
    id = created!.id;
  }
  await auditStaff(db, {
    action: "campaign.saved",
    actorUserId: staffId,
    entityType: "campaign",
    entityId: id,
    after: { name: input.name.trim(), channel: input.channel },
  });
  return id;
}

type Person = { recipient: string; userId: string | null; locale: Locale };

const localeOr = (value: string | null): Locale =>
  value && isLocale(value) ? value : "en";

/**
 * Everyone who may receive marketing on `channel` right now: account holders who switched it on
 * (with a confirmed email, or a confirmed phone), and for email also confirmed newsletter sign-ups.
 * Each person once, in their own language.
 */
export async function audience(
  db: Database,
  channel: Channel,
): Promise<Person[]> {
  const wanted = and(
    eq(s.notificationPreferences.channel, channel),
    eq(s.notificationPreferences.purpose, "marketing"),
    eq(s.notificationPreferences.isEnabled, true),
    eq(s.users.status, "active"),
  );
  if (channel === "email") {
    const [members, subscribers] = await Promise.all([
      db
        .select({
          recipient: s.users.email,
          userId: s.users.id,
          locale: s.users.preferredLocale,
        })
        .from(s.notificationPreferences)
        .innerJoin(s.users, eq(s.users.id, s.notificationPreferences.userId))
        .where(and(wanted, eq(s.users.emailVerified, true))),
      db
        .select({
          recipient: s.newsletterSubscriptions.email,
          locale: s.newsletterSubscriptions.locale,
        })
        .from(s.newsletterSubscriptions)
        .where(eq(s.newsletterSubscriptions.status, "confirmed")),
    ]);
    const people = new Map<string, Person>();
    for (const row of members)
      people.set(row.recipient, {
        recipient: row.recipient,
        userId: row.userId,
        locale: localeOr(row.locale),
      });
    for (const row of subscribers)
      if (!people.has(row.recipient))
        people.set(row.recipient, {
          recipient: row.recipient,
          userId: null,
          locale: localeOr(row.locale),
        });
    return [...people.values()];
  }
  const rows = await db
    .select({
      recipient: s.customerProfiles.phone,
      userId: s.users.id,
      locale: s.users.preferredLocale,
    })
    .from(s.notificationPreferences)
    .innerJoin(s.users, eq(s.users.id, s.notificationPreferences.userId))
    .innerJoin(
      s.customerProfiles,
      eq(s.customerProfiles.userId, s.notificationPreferences.userId),
    )
    .where(
      and(
        wanted,
        isNotNull(s.customerProfiles.phone),
        isNotNull(s.customerProfiles.phoneVerifiedAt),
      ),
    );
  const seen = new Set<string>();
  return rows.flatMap((row) => {
    if (!row.recipient || seen.has(row.recipient)) return [];
    seen.add(row.recipient);
    return [
      {
        recipient: row.recipient,
        userId: row.userId,
        locale: localeOr(row.locale),
      },
    ];
  });
}

/** How many people each channel would reach now, by language. */
export async function audienceSizes(db: Database) {
  const result = {} as Record<
    Channel,
    { total: number; byLocale: Record<Locale, number> }
  >;
  for (const channel of ["email", "sms", "whatsapp"] as const) {
    const people = await audience(db, channel);
    const byLocale = Object.fromEntries(locales.map((l) => [l, 0])) as Record<
      Locale,
      number
    >;
    for (const person of people) byLocale[person.locale] += 1;
    result[channel] = { total: people.length, byLocale };
  }
  return result;
}

/**
 * Queues the campaign for everyone in its audience. The background job sends it (a first batch goes
 * at once), and consent is checked again for each person just before their message goes.
 */
export async function sendCampaign(
  db: Database,
  id: string,
  staffId: string,
): Promise<number> {
  const [campaign] = await db
    .select()
    .from(s.marketingCampaigns)
    .where(eq(s.marketingCampaigns.id, id));
  if (!campaign) throw new MessagingRefused("That campaign no longer exists.");
  if (campaign.status !== "draft")
    throw new MessagingRefused("This campaign was already sent or cancelled.");
  const errors = checkCampaign(campaign);
  if (Object.keys(errors).length > 0)
    throw new MessagingRefused(Object.values(errors)[0]!);
  const people = await audience(db, campaign.channel);
  if (people.length === 0)
    throw new MessagingRefused(
      `Nobody has agreed to marketing by ${channelNames[campaign.channel]} yet, so there is no one to send it to.`,
    );
  // Claimed first, so two presses cannot send it twice.
  const claimed = await db
    .update(s.marketingCampaigns)
    .set({
      status: "sending",
      audienceSize: people.length,
      sentAt: sql`now()`,
      sentByUserId: staffId,
    })
    .where(
      and(
        eq(s.marketingCampaigns.id, id),
        eq(s.marketingCampaigns.status, "draft"),
      ),
    )
    .returning({ id: s.marketingCampaigns.id });
  if (claimed.length === 0)
    throw new MessagingRefused("This campaign was already sent or cancelled.");
  for (const person of people)
    await enqueue(db, {
      template: "campaign",
      channel: campaign.channel,
      recipient: person.recipient,
      locale: person.locale,
      userId: person.userId,
      campaignId: id,
      refs: { campaignId: id },
      dedupeKey: `campaign:${id}:${person.recipient}`,
    });
  await auditStaff(db, {
    action: "campaign.sent",
    actorUserId: staffId,
    entityType: "campaign",
    entityId: id,
    after: { audience: people.length, channel: campaign.channel },
  });
  return people.length;
}

/** Stops a draft, or the part of a campaign not sent yet. */
export async function cancelCampaign(
  db: Database,
  id: string,
  staffId: string,
): Promise<number> {
  const updated = await db
    .update(s.marketingCampaigns)
    .set({ status: "cancelled" })
    .where(
      and(
        eq(s.marketingCampaigns.id, id),
        inArray(s.marketingCampaigns.status, ["draft", "sending"]),
      ),
    )
    .returning({ id: s.marketingCampaigns.id });
  if (updated.length === 0)
    throw new MessagingRefused(
      "Only a draft or a campaign still sending can be stopped.",
    );
  const stopped = await db
    .update(s.notifications)
    .set({ status: "cancelled", lastError: "The campaign was stopped." })
    .where(
      and(
        eq(s.notifications.campaignId, id),
        eq(s.notifications.status, "queued"),
      ),
    )
    .returning({ id: s.notifications.id });
  await auditStaff(db, {
    action: "campaign.cancelled",
    actorUserId: staffId,
    entityType: "campaign",
    entityId: id,
    after: { stoppedMessages: stopped.length },
  });
  return stopped.length;
}

/** Marks campaigns whose every message has been dealt with as sent. Run by the background job. */
export async function finishCampaigns(db: Database): Promise<number> {
  const done = await db
    .update(s.marketingCampaigns)
    .set({ status: "sent" })
    .where(
      and(
        eq(s.marketingCampaigns.status, "sending"),
        sql`NOT EXISTS (SELECT 1 FROM "notifications" WHERE "notifications"."campaign_id" = "marketing_campaigns"."id" AND "notifications"."status" IN ('queued', 'sending'))`,
      ),
    )
    .returning({ id: s.marketingCampaigns.id });
  return done.length;
}

export async function listCampaigns(db: Database, page = 1) {
  const current = Math.max(1, page);
  const [rows, [count]] = await Promise.all([
    db
      .select({
        id: s.marketingCampaigns.id,
        name: s.marketingCampaigns.name,
        channel: s.marketingCampaigns.channel,
        status: s.marketingCampaigns.status,
        audienceSize: s.marketingCampaigns.audienceSize,
        createdAt: s.marketingCampaigns.createdAt,
        sentAt: s.marketingCampaigns.sentAt,
      })
      .from(s.marketingCampaigns)
      .orderBy(desc(s.marketingCampaigns.createdAt))
      .limit(CAMPAIGN_PAGE)
      .offset((current - 1) * CAMPAIGN_PAGE),
    db.select({ n: sql<number>`count(*)::int` }).from(s.marketingCampaigns),
  ]);
  return { rows, total: count?.n ?? 0, page: current };
}

export async function campaignDetail(db: Database, id: string) {
  const [campaign] = await db
    .select()
    .from(s.marketingCampaigns)
    .where(eq(s.marketingCampaigns.id, id));
  if (!campaign) return null;
  const counts = await db
    .select({
      status: s.notifications.status,
      n: sql<number>`count(*)::int`,
    })
    .from(s.notifications)
    .where(eq(s.notifications.campaignId, id))
    .groupBy(s.notifications.status);
  return {
    campaign,
    counts: Object.fromEntries(counts.map((c) => [c.status, c.n])) as Partial<
      Record<(typeof s.notifications.$inferSelect)["status"], number>
    >,
  };
}

// ---------------------------------------------------------------- the newsletter list

export const SUBSCRIBER_PAGE = 50;

export async function listSubscribers(
  db: Database,
  filter: { status?: string; q?: string; page?: number },
) {
  const where = and(
    filter.status &&
      (s.subscriptionStatuses as readonly string[]).includes(filter.status)
      ? eq(
          s.newsletterSubscriptions.status,
          filter.status as (typeof s.subscriptionStatuses)[number],
        )
      : undefined,
    filter.q
      ? sql`${s.newsletterSubscriptions.email} ILIKE ${`%${filter.q.toLowerCase().replace(/[%_\\]/g, "\\$&")}%`}`
      : undefined,
  );
  const page = Math.max(1, filter.page ?? 1);
  const [rows, [count], totals] = await Promise.all([
    db
      .select()
      .from(s.newsletterSubscriptions)
      .where(where)
      .orderBy(desc(s.newsletterSubscriptions.createdAt))
      .limit(SUBSCRIBER_PAGE)
      .offset((page - 1) * SUBSCRIBER_PAGE),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(s.newsletterSubscriptions)
      .where(where),
    db
      .select({
        status: s.newsletterSubscriptions.status,
        n: sql<number>`count(*)::int`,
      })
      .from(s.newsletterSubscriptions)
      .groupBy(s.newsletterSubscriptions.status),
  ]);
  return {
    rows,
    total: count?.n ?? 0,
    page,
    totals: Object.fromEntries(totals.map((t) => [t.status, t.n])) as Partial<
      Record<(typeof s.subscriptionStatuses)[number], number>
    >,
  };
}
