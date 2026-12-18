"use server";

import { redirect } from "next/navigation";
import type { CampaignContent } from "@/db/schema";
import { getDb } from "@/db";
import { locales } from "@/i18n/config";
import {
  cancelCampaign,
  checkCampaign,
  MessagingRefused,
  saveCampaign,
  sendCampaign,
  sendTest,
  type CampaignInput,
} from "@/lib/admin/messages";
import { guarded } from "@/lib/admin/guard";
import { text } from "@/lib/admin/parse";
import { auditStaff } from "@/lib/audit";
import type { FormState } from "@/lib/forms";
import { unsubscribe } from "@/lib/messages/consent";
import { cancelMessage, retryMessage } from "@/lib/messages/outbox";
import {
  currentDelivery,
  deliverOutbox,
  sendQueued,
} from "@/lib/messages/service";
import type { Channel } from "@/lib/messages/templates";

type Rest = [FormState, FormData];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const channelOf = (value: string): Channel | null =>
  value === "email" || value === "sms" || value === "whatsapp" ? value : null;

// ---------------------------------------------------------------- the message log

export async function retryMessageAction(id: string, ..._: Rest) {
  return guarded("settings.messages", async (member) => {
    const db = await getDb();
    await retryMessage(db, id);
    await auditStaff(db, {
      action: "message.retried",
      actorUserId: member.id,
      entityType: "notification",
      entityId: id,
    });
    await sendQueued(db, [id]);
    return "Queued again and tried once. Its line below shows how it went.";
  });
}

export async function cancelMessageAction(id: string, ..._: Rest) {
  return guarded("settings.messages", async (member) => {
    const db = await getDb();
    await cancelMessage(db, id);
    await auditStaff(db, {
      action: "message.cancelled",
      actorUserId: member.id,
      entityType: "notification",
      entityId: id,
    });
    return "Cancelled: it will not be sent.";
  });
}

export async function testMessageAction(
  channel: Channel,
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  return guarded("settings.messages", async (member) => {
    const recipient = text(formData, "recipient");
    try {
      return await sendTest(await getDb(), currentDelivery(), {
        channel,
        recipient,
        staffId: member.id,
      });
    } catch (error) {
      if (error instanceof MessagingRefused)
        return error.field
          ? {
              status: "error",
              fields: { [error.field]: error.message },
              values: { recipient },
            }
          : { status: "error", message: error.message, values: { recipient } };
      throw error;
    }
  });
}

// ---------------------------------------------------------------- campaigns

function readCampaign(formData: FormData): {
  input: CampaignInput;
  values: Record<string, string>;
} {
  const channel = channelOf(text(formData, "channel")) ?? "email";
  const content: CampaignContent = {};
  const values: Record<string, string> = {
    name: text(formData, "name"),
    channel,
  };
  for (const locale of locales) {
    const subject = text(formData, `subject_${locale}`);
    const body = text(formData, `body_${locale}`);
    const buttonLabel = text(formData, `buttonLabel_${locale}`);
    const buttonUrl = text(formData, `buttonUrl_${locale}`);
    const sms = text(formData, `sms_${locale}`);
    Object.assign(values, {
      [`subject_${locale}`]: subject,
      [`body_${locale}`]: body,
      [`buttonLabel_${locale}`]: buttonLabel,
      [`buttonUrl_${locale}`]: buttonUrl,
      [`sms_${locale}`]: sms,
    });
    // A language with nothing written is left out; its customers get another language's version.
    if (channel === "email" && (subject || body || buttonLabel || buttonUrl))
      content.email = {
        ...content.email,
        [locale]: {
          subject,
          body,
          ...(buttonLabel && { buttonLabel }),
          ...(buttonUrl && { buttonUrl }),
        },
      };
    if (channel === "sms" && sms)
      content.sms = { ...content.sms, [locale]: sms };
  }
  if (channel === "whatsapp") {
    content.whatsappTemplate = text(formData, "whatsappTemplate");
    values.whatsappTemplate = content.whatsappTemplate;
  }
  return { input: { name: values.name!, channel, content }, values };
}

export async function saveCampaignAction(
  id: string | null,
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  const { input, values } = readCampaign(formData);
  const fields = checkCampaign(input);
  if (Object.keys(fields).length > 0)
    return {
      status: "error",
      message: "Some parts need attention: see the notes beside them.",
      fields: {
        ...fields,
        // Errors per button are shown under the button's address.
        ...Object.fromEntries(
          Object.entries(fields)
            .filter(([key]) => key.startsWith("button_"))
            .map(([key, value]) => [
              key.replace("button_", "buttonUrl_"),
              value,
            ]),
        ),
      },
      values,
    };
  let saved = id;
  const result = await guarded("marketing.manage", async (member) => {
    saved = await saveCampaign(await getDb(), id, input, member.id);
  });
  if (result.status === "error") return { ...result, values };
  if (!id) redirect(`/admin/marketing/campaigns/${saved}`);
  return { status: "done", message: "Saved." };
}

export async function sendCampaignAction(id: string, ..._: Rest) {
  if (!UUID.test(id))
    return { status: "error" as const, message: "Not found." };
  return guarded("marketing.manage", async (member) => {
    const db = await getDb();
    const queued = await sendCampaign(db, id, member.id);
    // A first batch goes now; the background job sends the rest, every few minutes.
    await deliverOutbox(db);
    return `Sending to ${queued} ${queued === 1 ? "person" : "people"}. A first batch went now; the rest follow with the background job. Anyone who withdraws consent first is skipped.`;
  });
}

export async function cancelCampaignAction(id: string, ..._: Rest) {
  if (!UUID.test(id))
    return { status: "error" as const, message: "Not found." };
  return guarded("marketing.manage", async (member) => {
    const stopped = await cancelCampaign(await getDb(), id, member.id);
    return stopped > 0
      ? `Stopped. ${stopped} ${stopped === 1 ? "message was" : "messages were"} not sent.`
      : "Stopped.";
  });
}

// ---------------------------------------------------------------- the newsletter list

/** Takes an address off the list (for example when someone asks by phone or in person). */
export async function removeSubscriberAction(id: string, ..._: Rest) {
  if (!UUID.test(id))
    return { status: "error" as const, message: "Not found." };
  return guarded("marketing.manage", async (member) => {
    const db = await getDb();
    await unsubscribe(db, `s:${id}`);
    await auditStaff(db, {
      action: "newsletter.removed",
      actorUserId: member.id,
      entityType: "newsletter_subscription",
      entityId: id,
    });
    return "Removed: this address gets no more marketing email.";
  });
}
