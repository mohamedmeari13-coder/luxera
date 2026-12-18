"use client";

import Link from "next/link";
import { useActionState } from "react";
import {
  confirmEmail,
  createAccount,
  requestPasswordReset,
  resendConfirmation,
  resetPassword,
  signIn,
} from "@/app/actions/account";
import { BotCheck } from "@/components/BotCheck";
import { Button } from "@/components/ui/Button";
import { TextField } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Notice";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries";
import { idleForm } from "@/lib/forms";
import { FormMessage, PasswordField, useFocusOnError } from "./FormParts";

type Text = {
  account: Dictionary["account"];
  forms: Dictionary["forms"];
  mail: Dictionary["mail"];
};

const emailInput = {
  type: "email",
  name: "email",
  autoComplete: "email",
  inputMode: "email",
  spellCheck: false,
  autoCapitalize: "none",
  dir: "ltr",
  maxLength: 254,
  required: true,
} as const;

export function SignInForm({
  locale,
  next,
  t,
  forgotHref,
}: {
  locale: Locale;
  next: string;
  t: Text;
  forgotHref: string;
}) {
  const [state, action, pending] = useActionState(signIn, idleForm);
  const form = useFocusOnError(state);
  return (
    <div className="flex flex-col gap-6">
      <form
        ref={form}
        action={action}
        className="flex flex-col gap-5"
        noValidate
      >
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="next" value={next} />
        <FormMessage state={state} />
        <TextField
          label={t.forms.emailLabel}
          defaultValue={state.values?.email}
          error={state.fields?.email}
          {...emailInput}
        />
        <PasswordField
          label={t.account.password}
          showLabel={t.account.showPassword}
          name="password"
          autoComplete="current-password"
          maxLength={256}
          required
          error={state.fields?.password}
        />
        <Link
          href={forgotHref}
          className="-mt-2 self-start text-sm text-taupe underline decoration-line underline-offset-4 hover:text-onyx"
        >
          {t.account.forgotLink}
        </Link>
        <BotCheck action="signin" resetSignal={state} />
        <Button type="submit" variant="solid" size="lg" busy={pending}>
          {t.account.signInButton}
        </Button>
      </form>
      {state.flags?.unconfirmed && state.values?.email && (
        <ResendForm locale={locale} email={state.values.email} t={t} />
      )}
    </div>
  );
}

export function ResendForm({
  locale,
  email,
  t,
}: {
  locale: Locale;
  email: string;
  t: Text;
}) {
  const [state, action, pending] = useActionState(resendConfirmation, idleForm);
  return (
    <form action={action} className="flex flex-col items-start gap-3">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="email" value={email} />
      <FormMessage state={state} className="self-stretch" />
      {state.status !== "done" && (
        <>
          <BotCheck action="resend" resetSignal={state} />
          <Button type="submit" variant="outline" busy={pending}>
            {t.account.resendButton}
          </Button>
        </>
      )}
    </form>
  );
}

export function RegisterForm({ locale, t }: { locale: Locale; t: Text }) {
  const [state, action, pending] = useActionState(createAccount, idleForm);
  const form = useFocusOnError(state);
  if (state.status === "done") {
    return (
      <div
        className="flex flex-col gap-3 border-s-2 border-gold-ink bg-ivory px-6 py-6"
        role="status"
      >
        <h2 className="font-display text-2xl text-onyx">
          {t.account.checkInboxTitle}
        </h2>
        <p className="text-[0.9375rem] text-onyx/85">{state.message}</p>
        <p className="text-sm text-taupe">{t.account.checkInboxHint}</p>
      </div>
    );
  }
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
          defaultValue={state.values?.firstName}
          error={state.fields?.firstName}
        />
        <TextField
          label={t.account.lastName}
          name="lastName"
          autoComplete="family-name"
          maxLength={60}
          required
          defaultValue={state.values?.lastName}
          error={state.fields?.lastName}
        />
      </div>
      <TextField
        label={t.forms.emailLabel}
        defaultValue={state.values?.email}
        error={state.fields?.email}
        {...emailInput}
      />
      <PasswordField
        label={t.account.password}
        showLabel={t.account.showPassword}
        hint={t.account.passwordHint}
        name="password"
        autoComplete="new-password"
        minLength={8}
        maxLength={128}
        required
        error={state.fields?.password}
      />
      <BotCheck action="register" resetSignal={state} />
      <Button type="submit" variant="solid" size="lg" busy={pending}>
        {t.account.registerButton}
      </Button>
    </form>
  );
}

export function ForgotForm({
  locale,
  t,
  email,
}: {
  locale: Locale;
  t: Text;
  email?: string;
}) {
  const [state, action, pending] = useActionState(
    requestPasswordReset,
    idleForm,
  );
  const form = useFocusOnError(state);
  if (state.status === "done")
    return <Notice tone="emerald">{state.message}</Notice>;
  return (
    <form ref={form} action={action} className="flex flex-col gap-5" noValidate>
      <input type="hidden" name="locale" value={locale} />
      <FormMessage state={state} />
      <TextField
        label={t.forms.emailLabel}
        defaultValue={state.values?.email ?? email}
        error={state.fields?.email}
        {...emailInput}
      />
      <BotCheck action="forgot" resetSignal={state} />
      <Button type="submit" variant="solid" size="lg" busy={pending}>
        {t.account.forgotButton}
      </Button>
    </form>
  );
}

export function ResetForm({
  locale,
  token,
  t,
  forgotHref,
}: {
  locale: Locale;
  token: string;
  t: Text;
  forgotHref: string;
}) {
  const [state, action, pending] = useActionState(resetPassword, idleForm);
  const form = useFocusOnError(state);
  if (state.flags?.linkInvalid)
    return <LinkInvalid t={t} forgotHref={forgotHref} />;
  return (
    <form ref={form} action={action} className="flex flex-col gap-5" noValidate>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="token" value={token} />
      <FormMessage state={state} />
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
      <Button type="submit" variant="solid" size="lg" busy={pending}>
        {t.account.resetButton}
      </Button>
    </form>
  );
}

export function ConfirmForm({
  locale,
  token,
  t,
}: {
  locale: Locale;
  token: string;
  t: Text;
}) {
  const [state, action, pending] = useActionState(confirmEmail, idleForm);
  return (
    <form action={action} className="flex flex-col gap-5">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="token" value={token} />
      <FormMessage state={state} />
      {state.status !== "error" && (
        <Button type="submit" variant="solid" size="lg" busy={pending}>
          {t.mail.verifyAction}
        </Button>
      )}
    </form>
  );
}

export function LinkInvalid({
  t,
  forgotHref,
}: {
  t: Text;
  forgotHref: string;
}) {
  return (
    <div className="flex flex-col items-start gap-4">
      <Notice tone="topaz" className="self-stretch">
        {t.account.linkInvalid}
      </Notice>
      <Link
        href={forgotHref}
        className="text-[0.9375rem] text-onyx underline decoration-gold-ink underline-offset-4"
      >
        {t.account.requestNewLink}
      </Link>
    </div>
  );
}
