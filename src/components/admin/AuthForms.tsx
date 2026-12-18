"use client";

import { useActionState, useEffect, useRef } from "react";
import {
  acceptStaffInvite,
  makeBackupCodes,
  staffSecondStep,
  staffSignIn,
  type BackupCodesState,
} from "@/app/admin/actions/auth";
import { PasswordField } from "@/components/account/FormParts";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { idleForm } from "@/lib/forms";
import { Input } from "./forms";

function useFocusError(state: { status: string }) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.status !== "error") return;
    form.current
      ?.querySelector<HTMLElement>("[aria-invalid='true'], input")
      ?.focus();
  }, [state]);
  return form;
}

export function StaffSignInForm() {
  const [state, action, pending] = useActionState(staffSignIn, idleForm);
  const form = useFocusError(state);
  return (
    <form ref={form} action={action} noValidate className="flex flex-col gap-5">
      {state.message && <Notice tone="garnet">{state.message}</Notice>}
      <Input
        label="Work email"
        name="email"
        type="email"
        autoComplete="username"
        spellCheck={false}
        autoCapitalize="none"
        required
        defaultValue={state.values?.email}
        error={state.fields?.email}
      />
      <PasswordField
        label="Password"
        showLabel="Show password"
        name="password"
        autoComplete="current-password"
        required
        error={state.fields?.password}
      />
      <Button type="submit" busy={pending}>
        Continue
      </Button>
    </form>
  );
}

export function SecondStepForm({ enrolling }: { enrolling: boolean }) {
  const [state, action, pending] = useActionState(staffSecondStep, idleForm);
  const form = useFocusError(state);
  return (
    <form ref={form} action={action} noValidate className="flex flex-col gap-5">
      {state.message && <Notice tone="garnet">{state.message}</Notice>}
      <Input
        label={enrolling ? "Code from the app" : "Authenticator code"}
        hint={
          enrolling
            ? "The 6 digits the app shows for this store."
            : "The 6 digits your authenticator app shows now, or one of your backup codes."
        }
        name="code"
        inputMode={enrolling ? "numeric" : "text"}
        autoComplete="one-time-code"
        spellCheck={false}
        autoCapitalize="none"
        maxLength={12}
        required
        error={state.fields?.code}
        className="max-w-xs"
      />
      <Button type="submit" busy={pending}>
        {enrolling ? "Finish setting up" : "Sign in"}
      </Button>
    </form>
  );
}

export function InviteForm({
  token,
  needsPassword,
}: {
  token: string;
  needsPassword: boolean;
}) {
  const [state, action, pending] = useActionState(acceptStaffInvite, idleForm);
  const form = useFocusError(state);
  return (
    <form ref={form} action={action} noValidate className="flex flex-col gap-5">
      <input type="hidden" name="token" value={token} />
      {state.message && <Notice tone="garnet">{state.message}</Notice>}
      {needsPassword && (
        <PasswordField
          label="Choose a password"
          showLabel="Show password"
          hint="At least 12 characters. A few unrelated words make a strong one that is easy to type."
          name="password"
          autoComplete="new-password"
          required
          error={state.fields?.password}
        />
      )}
      <Button type="submit" busy={pending}>
        {needsPassword ? "Save password" : "Accept invitation"}
      </Button>
    </form>
  );
}

const noCodes: BackupCodesState = { status: "idle" };

export function BackupCodesForm({ needsCode }: { needsCode: boolean }) {
  const [state, action, pending] = useActionState(makeBackupCodes, noCodes);
  if (state.codes)
    return (
      <div className="flex flex-col gap-4">
        <Notice tone="emerald">{state.message}</Notice>
        <ol className="grid max-w-md grid-cols-2 gap-x-8 gap-y-2 border border-line bg-pearl p-5 text-base tracking-[0.08em] tabular-nums">
          {state.codes.map((code) => (
            <li key={code} className="select-all">
              {code}
            </li>
          ))}
        </ol>
        <p className="max-w-[60ch] text-sm text-taupe">
          Each code works once, in place of the authenticator code, if your
          phone is not at hand. Print them or keep them in a password manager,
          not on the same phone.
        </p>
      </div>
    );
  return (
    <form action={action} noValidate className="flex flex-col gap-4">
      {state.message && <Notice tone="garnet">{state.message}</Notice>}
      {needsCode && (
        <Input
          label="Authenticator code"
          hint="Making new codes stops the old ones from working."
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          required
          error={state.fields?.code}
          className="max-w-xs"
        />
      )}
      <div>
        <Button type="submit" size="sm" busy={pending}>
          Make backup codes
        </Button>
      </div>
    </form>
  );
}
