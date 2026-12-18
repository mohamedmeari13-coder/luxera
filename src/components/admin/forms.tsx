"use client";

import {
  startTransition,
  useActionState,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { Button, type ButtonVariant } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { cn } from "@/lib/cn";
import { idleForm, type FormState } from "@/lib/forms";

export type AdminAction = (
  state: FormState,
  formData: FormData,
) => Promise<FormState>;

/**
 * A form posting to a server action, with its message above the button. With `confirm`, the first
 * press asks "are you sure" in the page (no browser dialog) and the second does it.
 *
 * The form is sent by hand (not through React's form action), so a refused save keeps what was
 * typed; React would otherwise clear the fields. Without JavaScript it still posts normally.
 */
export function AdminForm({
  action,
  submit,
  children,
  confirm,
  variant = "solid",
  className,
  inline = false,
  resetOnDone = false,
  disabled = false,
}: {
  action: AdminAction;
  submit: string;
  children?: ReactNode | ((state: FormState) => ReactNode);
  confirm?: string;
  variant?: ButtonVariant;
  className?: string;
  inline?: boolean;
  resetOnDone?: boolean;
  /** For staff who may look but not change: every field and the button are switched off. */
  disabled?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, idleForm);
  const [asking, setAsking] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.status === "done" && resetOnDone) form.current?.reset();
    if (state.status === "error") {
      const invalid = form.current?.querySelector<HTMLElement>(
        "[aria-invalid='true']",
      );
      invalid?.focus();
    }
  }, [state, resetOnDone]);
  return (
    <form
      ref={form}
      action={formAction}
      onSubmit={(event) => {
        event.preventDefault();
        const submitter = (event.nativeEvent as SubmitEvent).submitter;
        const data = new FormData(event.currentTarget, submitter);
        // The "are you sure" step closes once the answer is sent; the button then shows it working.
        setAsking(false);
        startTransition(() => formAction(data));
      }}
      noValidate
      className={className}
    >
      <fieldset
        disabled={disabled}
        className={cn(
          "min-w-0",
          inline ? "flex flex-wrap items-end gap-3" : "flex flex-col gap-4",
        )}
      >
        {typeof children === "function" ? children(state) : children}
        {state.message && (
          <Notice
            tone={state.status === "error" ? "garnet" : "emerald"}
            className={inline ? "w-full" : undefined}
          >
            {state.message}
          </Notice>
        )}
        {confirm && asking ? (
          <div className="flex w-full flex-col gap-3 border-s-2 border-topaz bg-topaz-wash px-4 py-3">
            <p className="text-[0.9375rem] text-onyx">{confirm}</p>
            <div className="flex flex-wrap gap-3">
              <Button type="submit" size="sm" variant={variant} busy={pending}>
                {`Yes, ${submit.charAt(0).toLowerCase()}${submit.slice(1)}`}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setAsking(false)}
              >
                Keep it as it is
              </Button>
            </div>
          </div>
        ) : (
          <div>
            <Button
              type={confirm ? "button" : "submit"}
              size="sm"
              variant={variant}
              busy={pending}
              onClick={confirm ? () => setAsking(true) : undefined}
            >
              {submit}
            </Button>
          </div>
        )}
      </fieldset>
    </form>
  );
}

const control =
  "w-full rounded-[var(--radius-control)] border bg-pearl px-3 text-[0.9375rem] text-onyx placeholder:text-taupe/70 " +
  "focus:border-onyx focus:outline-2 focus:outline-offset-2 focus:outline-gold-ink disabled:opacity-50";

type Shell = {
  label: string;
  hint?: ReactNode;
  error?: string;
  className?: string;
};

function Wrap({
  id,
  label,
  hint,
  error,
  className,
  children,
}: Shell & { id: string; children: ReactNode }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {hint && !error && (
        <p id={`${id}-hint`} className="text-sm text-taupe">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-sm text-garnet">
          {error}
        </p>
      )}
    </div>
  );
}

function aria(id: string, hint: unknown, error: unknown) {
  return {
    "aria-invalid": error ? (true as const) : undefined,
    "aria-describedby":
      [hint && !error && `${id}-hint`, error && `${id}-error`]
        .filter(Boolean)
        .join(" ") || undefined,
  };
}

export function Input({
  label,
  hint,
  error,
  className,
  ...input
}: Shell & Omit<ComponentProps<"input">, "className">) {
  const id = useId();
  return (
    <Wrap id={id} label={label} hint={hint} error={error} className={className}>
      <input
        id={id}
        {...aria(id, hint, error)}
        className={cn(
          control,
          "h-10",
          error ? "border-garnet" : "border-stroke",
        )}
        {...input}
      />
    </Wrap>
  );
}

export function TextArea({
  label,
  hint,
  error,
  className,
  ...input
}: Shell & Omit<ComponentProps<"textarea">, "className">) {
  const id = useId();
  return (
    <Wrap id={id} label={label} hint={hint} error={error} className={className}>
      <textarea
        id={id}
        {...aria(id, hint, error)}
        className={cn(
          control,
          "min-h-24 py-2 leading-relaxed",
          error ? "border-garnet" : "border-stroke",
        )}
        {...input}
      />
    </Wrap>
  );
}

export function Select({
  label,
  hint,
  error,
  className,
  options,
  ...select
}: Shell &
  Omit<ComponentProps<"select">, "className"> & {
    options: Array<{ value: string; label: string }>;
  }) {
  const id = useId();
  return (
    <Wrap id={id} label={label} hint={hint} error={error} className={className}>
      <select
        id={id}
        {...aria(id, hint, error)}
        className={cn(
          control,
          "h-10",
          error ? "border-garnet" : "border-stroke",
        )}
        {...select}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </Wrap>
  );
}

export function Check({
  label,
  hint,
  className,
  ...input
}: {
  label: ReactNode;
  hint?: ReactNode;
  className?: string;
} & Omit<ComponentProps<"input">, "className" | "type">) {
  const id = useId();
  return (
    <div className={cn("flex items-start gap-2.5", className)}>
      <input
        id={id}
        type="checkbox"
        className="mt-1 size-4 shrink-0 accent-onyx"
        aria-describedby={hint ? `${id}-hint` : undefined}
        {...input}
      />
      <div className="flex flex-col">
        <label htmlFor={id} className="text-[0.9375rem]">
          {label}
        </label>
        {hint && (
          <p id={`${id}-hint`} className="text-sm text-taupe">
            {hint}
          </p>
        )}
      </div>
    </div>
  );
}
