"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type RefObject,
} from "react";
import { Icon } from "@/components/ui/Icon";
import { Notice } from "@/components/ui/Notice";
import { cn } from "@/lib/cn";
import type { FormState } from "@/lib/forms";

/**
 * After a failed submit, moves focus to the first field with an error so keyboard and screen-reader
 * users land on what needs fixing. Returns the ref to put on the <form>.
 */
export function useFocusOnError(
  state: FormState,
): RefObject<HTMLFormElement | null> {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.status !== "error") return;
    const invalid = form.current?.querySelector<HTMLElement>(
      "[aria-invalid='true']",
    );
    invalid?.focus();
  }, [state]);
  return form;
}

/**
 * React puts a form back to its first values after its action ends. For a <select> that would show
 * the first value again instead of what the customer chose, so this sets it back after each answer.
 */
export function useSelectValue(
  value: string | undefined,
  deps: unknown,
): RefObject<HTMLSelectElement | null> {
  const select = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    const element = select.current;
    if (!element || value === undefined) return;
    for (const option of element.options)
      option.defaultSelected = option.value === value;
    element.value = value;
  }, [value, deps]);
  return select;
}

/** The form-level message: an error (announced at once) or a confirmation. */
export function FormMessage({
  state,
  className,
}: {
  state: FormState;
  className?: string;
}) {
  if (!state.message) return null;
  return (
    <Notice
      tone={state.status === "error" ? "garnet" : "emerald"}
      className={className}
    >
      {state.message}
    </Notice>
  );
}

type PasswordProps = {
  label: string;
  showLabel: string;
  hint?: string;
  error?: string;
} & Omit<ComponentProps<"input">, "type" | "className">;

/** A password field with a "Show password" switch, so a long passphrase can be checked before sending. */
export function PasswordField({
  label,
  showLabel,
  hint,
  error,
  id: givenId,
  ...input
}: PasswordProps) {
  const autoId = useId();
  const id = givenId ?? autoId;
  const [shown, setShown] = useState(false);
  const described =
    [hint && !error && `${id}-hint`, error && `${id}-error`]
      .filter(Boolean)
      .join(" ") || undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-4">
        <label htmlFor={id} className="text-sm font-medium text-onyx">
          {label}
        </label>
        <button
          type="button"
          aria-pressed={shown}
          aria-controls={id}
          onClick={() => setShown((value) => !value)}
          className="text-sm text-taupe underline decoration-line underline-offset-4 hover:text-onyx"
        >
          {showLabel}
        </button>
      </div>
      <input
        id={id}
        type={shown ? "text" : "password"}
        aria-invalid={error ? true : undefined}
        aria-describedby={described}
        spellCheck={false}
        autoCapitalize="none"
        className={cn(
          "h-12 w-full rounded-[var(--radius-control)] border bg-ivory px-4 text-onyx transition-colors duration-150",
          "focus:border-onyx focus:outline-2 focus:outline-offset-2 focus:outline-gold-ink",
          error ? "border-garnet" : "border-stroke",
        )}
        {...input}
      />
      {hint && !error && (
        <p id={`${id}-hint`} className="text-sm text-taupe">
          {hint}
        </p>
      )}
      {error && (
        <p
          id={`${id}-error`}
          className="flex items-start gap-1.5 text-sm text-garnet"
        >
          <Icon name="alert" size={16} className="mt-0.5" />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}
