"use client";

import { useState } from "react";
import {
  saveCampaignAction,
  testMessageAction,
} from "@/app/admin/actions/messages";
import { AdminForm, Input, Select, TextArea } from "@/components/admin/forms";
import type { CampaignContent } from "@/db/schema";
import type { Channel } from "@/lib/messages/templates";

const languages = [
  ["en", "English", "ltr"],
  ["ar", "Arabic", "rtl"],
  ["he", "Hebrew", "rtl"],
] as const;

/** Sends the panel's test message on one channel. */
export function TestMessageForm({
  channel,
  placeholder,
  disabled,
}: {
  channel: Channel;
  placeholder: string;
  disabled?: boolean;
}) {
  return (
    <AdminForm
      action={testMessageAction.bind(null, channel)}
      submit="Send a test"
      variant="outline"
      inline
      disabled={disabled}
    >
      {(state) => (
        <Input
          label={
            channel === "email" ? "Send a test to" : "Send a test to the number"
          }
          name="recipient"
          type={channel === "email" ? "email" : "tel"}
          dir="ltr"
          placeholder={placeholder}
          defaultValue={state.values?.recipient}
          error={state.fields?.recipient}
          className="min-w-64 flex-1"
          required
        />
      )}
    </AdminForm>
  );
}

/**
 * A campaign: its name, channel and words in each language. A language left empty sends that
 * language's customers the English version (or another written one).
 */
export function CampaignForm({
  id,
  initial,
  disabled,
}: {
  id: string | null;
  initial?: { name: string; channel: Channel; content: CampaignContent };
  disabled?: boolean;
}) {
  const [channel, setChannel] = useState<Channel>(initial?.channel ?? "email");
  const start = (key: string, locale?: string): string => {
    if (!initial) return "";
    const c = initial.content;
    if (key === "name") return initial.name;
    if (key === "whatsappTemplate") return c.whatsappTemplate ?? "";
    if (key === "sms") return c.sms?.[locale as "en"] ?? "";
    const mail = c.email?.[locale as "en"];
    return (mail?.[key as "subject"] as string | undefined) ?? "";
  };
  return (
    <AdminForm
      action={saveCampaignAction.bind(null, id)}
      submit={id ? "Save the draft" : "Create the draft"}
      disabled={disabled}
    >
      {(state) => {
        const value = (name: string, fallback: string) =>
          state.values?.[name] ?? fallback;
        return (
          <>
            <div className="grid gap-4 md:grid-cols-2">
              <Input
                label="Name"
                hint="Only staff see it."
                name="name"
                maxLength={120}
                defaultValue={value("name", start("name"))}
                error={state.fields?.name}
                required
              />
              <Select
                label="Channel"
                name="channel"
                value={channel}
                onChange={(event) => setChannel(event.target.value as Channel)}
                options={[
                  { value: "email", label: "Email" },
                  { value: "sms", label: "SMS" },
                  { value: "whatsapp", label: "WhatsApp" },
                ]}
              />
            </div>
            {state.fields?.content && (
              <p className="text-sm text-garnet">{state.fields.content}</p>
            )}
            {channel === "email" &&
              languages.map(([locale, label, dir]) => (
                <fieldset
                  key={locale}
                  className="flex flex-col gap-4 border-t border-line pt-4"
                >
                  <legend className="pb-2 font-medium">{label}</legend>
                  <Input
                    label="Subject"
                    name={`subject_${locale}`}
                    dir={dir}
                    maxLength={150}
                    defaultValue={value(
                      `subject_${locale}`,
                      start("subject", locale),
                    )}
                    error={state.fields?.[`subject_${locale}`]}
                  />
                  <TextArea
                    label="Message"
                    hint="Leave an empty line between paragraphs."
                    name={`body_${locale}`}
                    dir={dir}
                    rows={7}
                    maxLength={5000}
                    defaultValue={value(
                      `body_${locale}`,
                      start("body", locale),
                    )}
                    error={state.fields?.[`body_${locale}`]}
                  />
                  <div className="grid gap-4 md:grid-cols-2">
                    <Input
                      label="Button words (optional)"
                      name={`buttonLabel_${locale}`}
                      dir={dir}
                      maxLength={40}
                      defaultValue={value(
                        `buttonLabel_${locale}`,
                        start("buttonLabel", locale),
                      )}
                    />
                    <Input
                      label="Button address (optional)"
                      name={`buttonUrl_${locale}`}
                      dir="ltr"
                      type="url"
                      placeholder="https://"
                      defaultValue={value(
                        `buttonUrl_${locale}`,
                        start("buttonUrl", locale),
                      )}
                      error={state.fields?.[`buttonUrl_${locale}`]}
                    />
                  </div>
                </fieldset>
              ))}
            {channel === "sms" &&
              languages.map(([locale, label, dir]) => (
                <TextArea
                  key={locale}
                  label={`Text in ${label}`}
                  hint="The store adds how to stop these messages at the end."
                  name={`sms_${locale}`}
                  dir={dir}
                  rows={3}
                  maxLength={480}
                  defaultValue={value(`sms_${locale}`, start("sms", locale))}
                  error={state.fields?.[`sms_${locale}`]}
                />
              ))}
            {channel === "whatsapp" && (
              <Input
                label="Template name"
                hint="A Marketing template Meta has approved, in each language your customers use. Templates with blanks are not supported for campaigns."
                name="whatsappTemplate"
                dir="ltr"
                placeholder="luxera_new_collection"
                defaultValue={value(
                  "whatsappTemplate",
                  start("whatsappTemplate"),
                )}
                error={state.fields?.whatsappTemplate}
              />
            )}
          </>
        );
      }}
    </AdminForm>
  );
}
