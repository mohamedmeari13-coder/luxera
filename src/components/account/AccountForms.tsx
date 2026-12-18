"use client";

import Link from "next/link";
import { useActionState } from "react";
import { changePassword, updateDetails } from "@/app/actions/account";
import { saveAddress } from "@/app/actions/addresses";
import { Button } from "@/components/ui/Button";
import { CheckboxField, SelectField, TextField } from "@/components/ui/Field";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries";
import { idleForm } from "@/lib/forms";
import { AddressFields, type CountryOption } from "./AddressFields";
import {
  FormMessage,
  PasswordField,
  useFocusOnError,
  useSelectValue,
} from "./FormParts";

type Text = {
  account: Dictionary["account"];
  address: Dictionary["address"];
  forms: Dictionary["forms"];
};

export function DetailsForm({
  locale,
  t,
  email,
  initial,
  languages,
}: {
  locale: Locale;
  t: Text;
  email: string;
  initial: {
    firstName: string;
    lastName: string;
    phone: string;
    language: string;
  };
  languages: Array<{ code: string; name: string }>;
}) {
  const [state, action, pending] = useActionState(updateDetails, idleForm);
  const form = useFocusOnError(state);
  const value = (name: keyof typeof initial) =>
    state.values?.[name] ?? initial[name];
  const language = useSelectValue(state.values?.language, state);
  return (
    <form ref={form} action={action} className="flex flex-col gap-5" noValidate>
      <input type="hidden" name="locale" value={locale} />
      <FormMessage state={state} />
      <div className="grid gap-5 sm:grid-cols-2">
        <TextField
          label={t.account.firstName}
          name="firstName"
          autoComplete="given-name"
          maxLength={60}
          required
          defaultValue={value("firstName")}
          error={state.fields?.firstName}
        />
        <TextField
          label={t.account.lastName}
          name="lastName"
          autoComplete="family-name"
          maxLength={60}
          required
          defaultValue={value("lastName")}
          error={state.fields?.lastName}
        />
      </div>
      <TextField
        label={t.forms.emailLabel}
        value={email}
        readOnly
        hint={t.account.emailFixed}
        dir="ltr"
      />
      <TextField
        label={t.account.phone}
        optionalLabel={t.forms.optional}
        hint={t.account.phoneHint}
        type="tel"
        name="phone"
        autoComplete="tel"
        inputMode="tel"
        dir="ltr"
        maxLength={24}
        defaultValue={value("phone")}
        error={state.fields?.phone}
      />
      <SelectField
        ref={language}
        label={t.account.language}
        name="language"
        defaultValue={value("language")}
        error={state.fields?.language}
      >
        {languages.map((option) => (
          <option key={option.code} value={option.code}>
            {option.name}
          </option>
        ))}
      </SelectField>
      <Button
        type="submit"
        variant="solid"
        busy={pending}
        className="self-start"
      >
        {t.account.save}
      </Button>
    </form>
  );
}

export function PasswordForm({ locale, t }: { locale: Locale; t: Text }) {
  const [state, action, pending] = useActionState(changePassword, idleForm);
  const form = useFocusOnError(state);
  return (
    <form ref={form} action={action} className="flex flex-col gap-5" noValidate>
      <input type="hidden" name="locale" value={locale} />
      <FormMessage state={state} />
      <PasswordField
        label={t.account.currentPassword}
        showLabel={t.account.showPassword}
        name="currentPassword"
        autoComplete="current-password"
        maxLength={256}
        required
        error={state.fields?.currentPassword}
      />
      <PasswordField
        label={t.account.newPassword}
        showLabel={t.account.showPassword}
        hint={t.account.passwordHint}
        name="password"
        autoComplete="new-password"
        minLength={8}
        maxLength={128}
        required
        error={state.fields?.password}
      />
      <Button
        type="submit"
        variant="outline"
        busy={pending}
        className="self-start"
      >
        {t.account.changePasswordButton}
      </Button>
    </form>
  );
}

export function AddressForm({
  locale,
  t,
  countries,
  initial,
  id,
  isDefault,
  cancelHref,
}: {
  locale: Locale;
  t: Text;
  countries: CountryOption[];
  initial?: Record<string, string | undefined>;
  id?: string;
  isDefault: boolean;
  cancelHref: string;
}) {
  const [state, action, pending] = useActionState(saveAddress, idleForm);
  const form = useFocusOnError(state);
  const makeDefault = state.values
    ? state.values.makeDefault === "on"
    : isDefault;
  return (
    <form ref={form} action={action} className="flex flex-col gap-6" noValidate>
      <input type="hidden" name="locale" value={locale} />
      {id && <input type="hidden" name="id" value={id} />}
      <FormMessage state={state} />
      <AddressFields
        t={t}
        countries={countries}
        state={state}
        initial={initial}
      />
      {!isDefault && (
        <CheckboxField
          key={String(makeDefault)}
          name="makeDefault"
          label={t.address.setDefault}
          defaultChecked={makeDefault}
        />
      )}
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" variant="solid" busy={pending}>
          {t.address.saveAddress}
        </Button>
        <Link
          href={cancelHref}
          className="text-[0.9375rem] text-taupe underline decoration-line underline-offset-4 hover:text-onyx"
        >
          {t.address.cancel}
        </Link>
      </div>
    </form>
  );
}
