"use client";

import { useActionState, useId, type ReactNode } from "react";
import { completeSignInCode } from "@/app/actions/account";
import {
  confirmTwoStep,
  deleteMyAccount,
  newBackupCodes,
  switchOffTwoStep,
} from "@/app/actions/security";
import { Button } from "@/components/ui/Button";
import { CheckboxField, TextField } from "@/components/ui/Field";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries";
import { idleForm, type FormState } from "@/lib/forms";
import { FormMessage, PasswordField, useFocusOnError } from "./FormParts";

type Text = Dictionary["account"];

/** A code field: digits on phones, but letters allowed too, for a backup code. */
function CodeField({
  label,
  error,
  autoFocus,
}: {
  label: string;
  error?: string;
  autoFocus?: boolean;
}) {
  return (
    <TextField
      label={label}
      name="code"
      autoComplete="one-time-code"
      inputMode="text"
      spellCheck={false}
      autoCapitalize="none"
      maxLength={12}
      required
      autoFocus={autoFocus}
      error={error}
      className="max-w-60"
    />
  );
}

/** Backup codes, shown once after they are made. */
function BackupCodes({ t, state }: { t: Text; state: FormState }) {
  const titleId = useId();
  if (state.status !== "done" || !state.lines?.length) return null;
  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-3 border border-line bg-ivory p-5"
    >
      <h3 id={titleId} className="font-display text-xl text-onyx">
        {t.twoStepBackupTitle}
      </h3>
      <p className="text-[0.9375rem] text-onyx/85">{t.twoStepBackupText}</p>
      <ul
        dir="ltr"
        className="grid grid-cols-2 gap-x-8 gap-y-1.5 font-mono text-base tabular-nums text-onyx sm:max-w-sm"
      >
        {state.lines.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
    </section>
  );
}

export function SignInCodeForm({
  locale,
  next,
  t,
}: {
  locale: Locale;
  next: string;
  t: Text;
}) {
  const [state, action, pending] = useActionState(completeSignInCode, idleForm);
  const form = useFocusOnError(state);
  return (
    <form ref={form} action={action} className="flex flex-col gap-5" noValidate>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="next" value={next} />
      <FormMessage state={state} />
      <CodeField label={t.codeOrBackup} error={state.fields?.code} autoFocus />
      <Button type="submit" busy={pending} className="self-start">
        {t.codeButton}
      </Button>
    </form>
  );
}

/**
 * The set-up: `children` is the QR code and key, which leave the page once the code is confirmed,
 * and the backup codes take their place.
 */
export function TwoStepConfirmForm({
  locale,
  t,
  children,
}: {
  locale: Locale;
  t: Text;
  children: ReactNode;
}) {
  const [state, action, pending] = useActionState(confirmTwoStep, idleForm);
  const form = useFocusOnError(state);
  if (state.status === "done") return <BackupCodes t={t} state={state} />;
  return (
    <form ref={form} action={action} className="flex flex-col gap-5" noValidate>
      {children}
      <input type="hidden" name="locale" value={locale} />
      <FormMessage state={state} />
      <CodeField label={t.twoStepCode} error={state.fields?.code} />
      <Button type="submit" busy={pending} className="self-start">
        {t.twoStepConfirm}
      </Button>
    </form>
  );
}

export function BackupCodesForm({ locale, t }: { locale: Locale; t: Text }) {
  const [state, action, pending] = useActionState(newBackupCodes, idleForm);
  const form = useFocusOnError(state);
  if (state.status === "done") return <BackupCodes t={t} state={state} />;
  return (
    <form ref={form} action={action} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="locale" value={locale} />
      <p className="text-[0.9375rem] text-onyx/85">{t.twoStepNewCodesText}</p>
      <FormMessage state={state} />
      <CodeField label={t.twoStepCode} error={state.fields?.code} />
      <Button
        type="submit"
        variant="outline"
        size="sm"
        busy={pending}
        className="self-start"
      >
        {t.twoStepNewCodes}
      </Button>
    </form>
  );
}

export function TwoStepOffForm({ locale, t }: { locale: Locale; t: Text }) {
  const [state, action, pending] = useActionState(switchOffTwoStep, idleForm);
  const form = useFocusOnError(state);
  return (
    <form ref={form} action={action} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="locale" value={locale} />
      <p className="text-[0.9375rem] text-onyx/85">{t.twoStepTurnOffText}</p>
      <FormMessage state={state} />
      <PasswordField
        label={t.password}
        showLabel={t.showPassword}
        name="password"
        autoComplete="current-password"
        maxLength={256}
        required
        error={state.fields?.password}
      />
      <CodeField label={t.codeOrBackup} error={state.fields?.code} />
      <Button
        type="submit"
        variant="outline"
        size="sm"
        busy={pending}
        className="self-start"
      >
        {t.twoStepTurnOff}
      </Button>
    </form>
  );
}

export function DeleteAccountForm({ locale, t }: { locale: Locale; t: Text }) {
  const [state, action, pending] = useActionState(deleteMyAccount, idleForm);
  const form = useFocusOnError(state);
  const confirmError = state.fields?.confirm;
  return (
    <form ref={form} action={action} className="flex flex-col gap-5" noValidate>
      <input type="hidden" name="locale" value={locale} />
      <FormMessage state={state} />
      <PasswordField
        label={t.password}
        showLabel={t.showPassword}
        name="password"
        autoComplete="current-password"
        maxLength={256}
        required
        error={state.fields?.password}
      />
      <div className="flex flex-col gap-1.5">
        <CheckboxField
          label={t.deleteConfirm}
          name="confirm"
          value="yes"
          aria-invalid={confirmError ? true : undefined}
        />
        {confirmError && (
          <p className="text-sm text-garnet" role="alert">
            {confirmError}
          </p>
        )}
      </div>
      <Button
        type="submit"
        variant="outline"
        busy={pending}
        className="self-start"
      >
        {t.deleteButton}
      </Button>
    </form>
  );
}
