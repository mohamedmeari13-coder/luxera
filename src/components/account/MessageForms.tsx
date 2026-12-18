"use client";

import { useActionState } from "react";
import {
  confirmNewsletter,
  confirmPhone,
  saveOffers,
  sendPhoneCode,
  subscribeNewsletter,
  unsubscribeFromLink,
} from "@/app/actions/messages";
import { BotCheck } from "@/components/BotCheck";
import { Button } from "@/components/ui/Button";
import { CheckboxField, TextField } from "@/components/ui/Field";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries";
import { fill } from "@/i18n/fill";
import { idleForm } from "@/lib/forms";
import { FormMessage, useFocusOnError } from "./FormParts";

type Text = Dictionary["messages"];

/** News and offers, one box per channel. Phone channels wait for a confirmed number. */
export function OffersForm({
  locale,
  t,
  initial,
  phoneConfirmed,
  emailConfirmed,
}: {
  locale: Locale;
  t: Text;
  initial: { email: boolean; sms: boolean; whatsapp: boolean };
  phoneConfirmed: boolean;
  emailConfirmed: boolean;
}) {
  const [state, action, pending] = useActionState(saveOffers, idleForm);
  const form = useFocusOnError(state);
  return (
    <form ref={form} action={action} className="flex flex-col gap-5">
      <input type="hidden" name="locale" value={locale} />
      <FormMessage state={state} />
      <fieldset className="flex flex-col gap-4">
        <legend className="sr-only">{t.offersTitle}</legend>
        <CheckboxField
          name="email"
          label={t.offersEmail}
          defaultChecked={initial.email}
          disabled={!emailConfirmed && !initial.email}
          hint={!emailConfirmed ? t.offersNeedEmail : undefined}
        />
        <CheckboxField
          name="sms"
          label={t.offersSms}
          defaultChecked={initial.sms}
          disabled={!phoneConfirmed}
          hint={!phoneConfirmed ? t.offersNeedPhone : undefined}
        />
        <CheckboxField
          name="whatsapp"
          label={t.offersWhatsapp}
          defaultChecked={initial.whatsapp}
          disabled={!phoneConfirmed}
          hint={!phoneConfirmed ? t.offersNeedPhone : undefined}
        />
      </fieldset>
      <Button
        type="submit"
        variant="outline"
        className="self-start"
        disabled={pending}
      >
        {t.offersSave}
      </Button>
    </form>
  );
}

/** Confirming the phone number: send a code, then type it in. */
export function PhoneForm({ locale, t }: { locale: Locale; t: Text }) {
  const [sent, send, sending] = useActionState(sendPhoneCode, idleForm);
  const [checked, check, checking] = useActionState(confirmPhone, idleForm);
  const codeForm = useFocusOnError(checked);
  const showCode =
    (sent.flags?.codeSent || checked.flags?.codeSent) &&
    checked.status !== "done";
  return (
    <div className="flex flex-col gap-5">
      {checked.status === "done" ? (
        <FormMessage state={checked} />
      ) : (
        <>
          <form action={send} className="flex flex-col gap-4">
            <input type="hidden" name="locale" value={locale} />
            <FormMessage state={sent} />
            <Button
              type="submit"
              variant="outline"
              size="sm"
              className="self-start"
              disabled={sending}
            >
              {t.phoneSend}
            </Button>
          </form>
          {showCode && (
            <form
              ref={codeForm}
              action={check}
              className="flex flex-col gap-4 sm:flex-row sm:items-end"
              noValidate
            >
              <input type="hidden" name="locale" value={locale} />
              <TextField
                label={t.phoneCode}
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                dir="ltr"
                required
                error={checked.fields?.code}
                className="sm:w-48"
              />
              <Button type="submit" disabled={checking}>
                {t.phoneConfirm}
              </Button>
            </form>
          )}
        </>
      )}
    </div>
  );
}

/** The footer sign-up. The consent wording sits beside the button, not behind a link. */
export function NewsletterForm({
  locale,
  t,
  brand,
}: {
  locale: Locale;
  t: Text;
  brand: string;
}) {
  const [state, action, pending] = useActionState(
    subscribeNewsletter,
    idleForm,
  );
  if (state.status === "done")
    return (
      <p role="status" className="max-w-md text-[0.9375rem] text-onyx">
        {state.message}
      </p>
    );
  return (
    <form action={action} className="flex max-w-md flex-col gap-3" noValidate>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="source" value="footer" />
      {/* Left empty by people; robots fill it in. */}
      <div aria-hidden="true" className="hidden">
        <label>
          Website
          <input type="text" name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <TextField
          label={t.newsletterEmail}
          name="email"
          type="email"
          autoComplete="email"
          dir="ltr"
          required
          maxLength={254}
          defaultValue={state.values?.email}
          error={state.fields?.email}
          className="flex-1"
        />
        <Button type="submit" disabled={pending} className="sm:mt-7">
          {t.newsletterButton}
        </Button>
      </div>
      <BotCheck action="newsletter" resetSignal={state} lazy />
      {state.status === "error" && !state.fields && (
        <FormMessage state={state} />
      )}
      <p className="text-sm text-taupe">
        {fill(t.newsletterConsent, { brand })}
      </p>
    </form>
  );
}

/** One button that acts on a signed link: confirming a subscription, or unsubscribing. */
export function LinkActionForm({
  locale,
  kind,
  fields,
  label,
}: {
  locale: Locale;
  kind: "confirm" | "unsubscribe";
  fields: Record<string, string>;
  label: string;
}) {
  const [state, action, pending] = useActionState(
    kind === "confirm" ? confirmNewsletter : unsubscribeFromLink,
    idleForm,
  );
  if (state.status !== "idle") return <FormMessage state={state} />;
  return (
    <form action={action}>
      <input type="hidden" name="locale" value={locale} />
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <Button type="submit" disabled={pending}>
        {label}
      </Button>
    </form>
  );
}
