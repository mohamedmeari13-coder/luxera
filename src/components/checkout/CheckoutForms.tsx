"use client";

import { useActionState } from "react";
import {
  applyCouponCode,
  chooseDeliveryMethod,
  choosePoints,
  removeCouponCode,
  saveCheckoutAddress,
  saveCheckoutEmail,
  stopUsingPoints,
} from "@/app/actions/checkout";
import {
  AddressFields,
  type AddressText,
  type CountryOption,
} from "@/components/account/AddressFields";
import { FormMessage, useFocusOnError } from "@/components/account/FormParts";
import { Button } from "@/components/ui/Button";
import { CheckboxField, SelectField, TextField } from "@/components/ui/Field";
import type { Locale } from "@/i18n/config";
import { idleForm } from "@/lib/forms";

export function ContactForm({
  locale,
  email,
  reminder,
  labels,
}: {
  locale: Locale;
  email: string;
  reminder: boolean;
  labels: {
    email: string;
    hint: string;
    continue: string;
    /** Null when bag reminders are off or email is not connected: no box. */
    reminder: string | null;
    reminderHint: string;
  };
}) {
  const [state, action, pending] = useActionState(saveCheckoutEmail, idleForm);
  const form = useFocusOnError(state);
  return (
    <form ref={form} action={action} className="flex flex-col gap-5" noValidate>
      <input type="hidden" name="locale" value={locale} />
      <TextField
        label={labels.email}
        hint={labels.hint}
        type="email"
        name="email"
        autoComplete="email"
        inputMode="email"
        spellCheck={false}
        autoCapitalize="none"
        maxLength={254}
        required
        dir="ltr"
        defaultValue={state.values?.email ?? email}
        error={state.fields?.email}
      />
      {labels.reminder && (
        <CheckboxField
          name="reminder"
          label={labels.reminder}
          hint={labels.reminderHint}
          defaultChecked={reminder}
        />
      )}
      <Button
        type="submit"
        variant="solid"
        busy={pending}
        className="self-start"
      >
        {labels.continue}
      </Button>
    </form>
  );
}

export function DeliveryAddressForm({
  locale,
  t,
  countries,
  initial,
  canSave,
  updates,
  labels,
}: {
  locale: Locale;
  t: AddressText;
  countries: CountryOption[];
  initial?: Record<string, string | undefined>;
  canSave: boolean;
  /** Phone channels this store can send order updates on, and the current choice. */
  updates: { options: Array<{ value: string; label: string }>; chosen: string };
  labels: {
    countryHint: string;
    saveToBook: string;
    continue: string;
    updates: string;
    updatesHint: string;
  };
}) {
  const [state, action, pending] = useActionState(
    saveCheckoutAddress,
    idleForm,
  );
  const form = useFocusOnError(state);
  const save = state.values ? state.values.saveToBook === "on" : true;
  return (
    <form ref={form} action={action} className="flex flex-col gap-6" noValidate>
      <input type="hidden" name="locale" value={locale} />
      <FormMessage state={state} />
      <AddressFields
        t={t}
        countries={countries}
        state={state}
        initial={initial}
        countryHint={labels.countryHint}
      />
      {updates.options.length > 1 && (
        <SelectField
          key={state.values?.updates ?? updates.chosen}
          label={labels.updates}
          hint={labels.updatesHint}
          name="updates"
          defaultValue={state.values?.updates ?? updates.chosen}
        >
          {updates.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </SelectField>
      )}
      {canSave && (
        <CheckboxField
          key={String(save)}
          name="saveToBook"
          label={labels.saveToBook}
          defaultChecked={save}
        />
      )}
      <Button
        type="submit"
        variant="solid"
        busy={pending}
        className="self-start"
      >
        {labels.continue}
      </Button>
    </form>
  );
}

export type MethodChoice = {
  id: string;
  name: string;
  detail: string;
  note: string;
  price: string;
};

export function MethodForm({
  locale,
  options,
  chosen,
  labels,
}: {
  locale: Locale;
  options: MethodChoice[];
  chosen: string | null;
  labels: { legend: string; continue: string };
}) {
  const [state, action, pending] = useActionState(
    chooseDeliveryMethod,
    idleForm,
  );
  return (
    <form action={action} className="flex flex-col gap-5">
      <input type="hidden" name="locale" value={locale} />
      <FormMessage state={state} />
      <fieldset className="flex flex-col gap-3">
        <legend className="sr-only">{labels.legend}</legend>
        {options.map((option, index) => (
          <label
            key={option.id}
            className="flex cursor-pointer items-start gap-4 border border-line bg-ivory px-5 py-4 has-[:checked]:border-onyx has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-gold-ink"
          >
            <input
              type="radio"
              name="methodId"
              value={option.id}
              defaultChecked={chosen ? chosen === option.id : index === 0}
              className="mt-1 size-4 accent-onyx focus-visible:outline-none"
            />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-[0.9375rem] font-medium text-onyx">
                {option.name}
              </span>
              <span className="text-sm text-taupe">{option.detail}</span>
              {option.note && (
                <span className="text-sm text-taupe">{option.note}</span>
              )}
            </span>
            <span className="text-[0.9375rem] tabular-nums text-onyx">
              {option.price}
            </span>
          </label>
        ))}
      </fieldset>
      <Button
        type="submit"
        variant="solid"
        busy={pending}
        className="self-start"
      >
        {labels.continue}
      </Button>
    </form>
  );
}

/** The discount code box in the order summary: a field, or the code in use with a way to remove it. */
export function CouponForm({
  locale,
  applied,
  labels,
}: {
  locale: Locale;
  applied: string | null;
  labels: { code: string; apply: string; remove: string; line: string };
}) {
  const [state, action, pending] = useActionState(applyCouponCode, idleForm);
  if (applied)
    return (
      <form
        action={removeCouponCode}
        className="flex items-center justify-between gap-3 text-sm"
      >
        <input type="hidden" name="locale" value={locale} />
        <span className="text-onyx">{labels.line}</span>
        <button
          type="submit"
          className="text-onyx underline decoration-line underline-offset-4 hover:decoration-gold-ink"
        >
          {labels.remove}
        </button>
      </form>
    );
  return (
    <form action={action} className="flex items-start gap-2" noValidate>
      <input type="hidden" name="locale" value={locale} />
      <TextField
        label={labels.code}
        name="code"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        maxLength={40}
        dir="ltr"
        defaultValue={state.values?.code}
        error={state.fields?.code}
        className="min-w-0 flex-1"
      />
      <Button
        type="submit"
        variant="outline"
        busy={pending}
        className="mt-7 shrink-0"
      >
        {labels.apply}
      </Button>
    </form>
  );
}

/** Loyalty points: how many to spend on this order. */
export function PointsForm({
  locale,
  using,
  balance,
  labels,
}: {
  locale: Locale;
  using: number;
  balance: number;
  labels: {
    title: string;
    balance: string;
    rule: string;
    amount: string;
    use: string;
    stop: string;
    using: string | null;
  };
}) {
  const [state, action, pending] = useActionState(choosePoints, idleForm);
  return (
    <div className="flex flex-col gap-3 border-t border-line pt-4">
      <p className="text-[0.9375rem] text-onyx">{labels.title}</p>
      <p className="text-sm text-taupe">
        {labels.balance} {labels.rule}
      </p>
      {labels.using ? (
        <form
          action={stopUsingPoints}
          className="flex items-center justify-between gap-3 text-sm"
        >
          <input type="hidden" name="locale" value={locale} />
          <span className="text-onyx">{labels.using}</span>
          <button
            type="submit"
            className="text-onyx underline decoration-line underline-offset-4 hover:decoration-gold-ink"
          >
            {labels.stop}
          </button>
        </form>
      ) : (
        <form action={action} className="flex items-start gap-2" noValidate>
          <input type="hidden" name="locale" value={locale} />
          <TextField
            label={labels.amount}
            name="points"
            inputMode="numeric"
            dir="ltr"
            defaultValue={state.values?.points ?? String(using || balance)}
            error={state.fields?.points}
            className="min-w-0 flex-1"
          />
          <Button
            type="submit"
            variant="outline"
            busy={pending}
            className="mt-7 shrink-0"
          >
            {labels.use}
          </Button>
        </form>
      )}
    </div>
  );
}
