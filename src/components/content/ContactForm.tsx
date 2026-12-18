"use client";

import { useActionState } from "react";
import { sendContactMessage } from "@/app/actions/contact";
import {
  FormMessage,
  useFocusOnError,
  useSelectValue,
} from "@/components/account/FormParts";
import { BotCheck } from "@/components/BotCheck";
import { Button } from "@/components/ui/Button";
import { SelectField, TextAreaField, TextField } from "@/components/ui/Field";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries";
import { idleForm } from "@/lib/forms";

export function ContactForm({
  locale,
  t,
  initial,
}: {
  locale: Locale;
  t: Dictionary["content"];
  /** What the shop already knows: a signed-in customer's name and email, an order number. */
  initial: { name: string; email: string; orderNumber: string; topic: string };
}) {
  const [state, action, pending] = useActionState(sendContactMessage, idleForm);
  const form = useFocusOnError(state);
  const value = (name: keyof typeof initial | "phone" | "message") =>
    state.values?.[name] ??
    (name in initial ? initial[name as keyof typeof initial] : "");
  const topic = useSelectValue(value("topic") || undefined, state);
  if (state.status === "done")
    return (
      <div className="flex flex-col gap-4">
        <p role="status" className="text-lg text-onyx">
          {state.message}
        </p>
        <a
          href="?"
          className="w-fit text-[0.9375rem] underline decoration-gold-ink underline-offset-6"
        >
          {t.contactAnother}
        </a>
      </div>
    );
  return (
    <form ref={form} action={action} noValidate className="flex flex-col gap-5">
      <input type="hidden" name="locale" value={locale} />
      {/* Left empty by people; robots fill it in. */}
      <div aria-hidden="true" className="hidden">
        <label>
          Website
          <input type="text" name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <TextField
          label={t.contactName}
          name="name"
          autoComplete="name"
          required
          maxLength={100}
          defaultValue={value("name")}
          error={state.fields?.name}
        />
        <TextField
          label={t.contactEmail}
          name="email"
          type="email"
          autoComplete="email"
          dir="ltr"
          required
          maxLength={254}
          defaultValue={value("email")}
          error={state.fields?.email}
        />
        <TextField
          label={t.contactPhone}
          name="phone"
          type="tel"
          autoComplete="tel"
          dir="ltr"
          maxLength={30}
          defaultValue={value("phone")}
          error={state.fields?.phone}
        />
        <TextField
          label={t.contactOrder}
          name="orderNumber"
          dir="ltr"
          maxLength={40}
          hint={t.contactOrderHint}
          defaultValue={value("orderNumber")}
          error={state.fields?.orderNumber}
        />
      </div>
      <SelectField
        ref={topic}
        label={t.contactTopic}
        name="topic"
        required
        defaultValue={value("topic") || "order"}
        error={state.fields?.topic}
      >
        {(
          Object.keys(t.contactTopics) as Array<keyof typeof t.contactTopics>
        ).map((key) => (
          <option key={key} value={key}>
            {t.contactTopics[key]}
          </option>
        ))}
      </SelectField>
      <TextAreaField
        label={t.contactMessage}
        name="message"
        required
        maxLength={4000}
        rows={7}
        defaultValue={value("message")}
        error={state.fields?.message}
      />
      <BotCheck action="contact" resetSignal={state} />
      {state.status === "error" && <FormMessage state={state} />}
      <div className="flex flex-col gap-3">
        <Button type="submit" disabled={pending} className="w-fit">
          {t.contactSend}
        </Button>
        <p className="text-sm text-taupe">{t.contactPrivacy}</p>
      </div>
    </form>
  );
}
