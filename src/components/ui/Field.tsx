import { useId, type ComponentProps, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Icon } from "./Icon";

/*
 * Form fields: a visible label above, an optional hint, and an error that names the fix. The error
 * is tied to the control with aria-describedby and marks it aria-invalid, so screen readers say it.
 */
type FieldShell = {
  label: string;
  hint?: string;
  error?: string;
  optionalLabel?: string;
  className?: string;
};

const controlBase =
  "w-full rounded-[var(--radius-control)] border bg-ivory px-4 text-onyx placeholder:text-taupe/70 transition-colors duration-150 " +
  "focus:border-onyx focus:outline-2 focus:outline-offset-2 focus:outline-gold-ink disabled:opacity-50";

function describedBy(...ids: Array<string | false | undefined>) {
  const list = ids.filter(Boolean).join(" ");
  return list || undefined;
}

function Shell({
  id,
  label,
  hint,
  error,
  optionalLabel,
  className,
  children,
}: FieldShell & { id: string; children: ReactNode }) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-sm font-medium text-onyx">
        {label}
        {optionalLabel && (
          <span className="ms-1.5 font-normal text-taupe">
            ({optionalLabel})
          </span>
        )}
      </label>
      {children}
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

type TextFieldProps = FieldShell & Omit<ComponentProps<"input">, "className">;

export function TextField({
  label,
  hint,
  error,
  optionalLabel,
  className,
  id: givenId,
  ...input
}: TextFieldProps) {
  const autoId = useId();
  const id = givenId ?? autoId;
  return (
    <Shell
      id={id}
      label={label}
      hint={hint}
      error={error}
      optionalLabel={optionalLabel}
      className={className}
    >
      <input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(
          hint && !error && `${id}-hint`,
          error && `${id}-error`,
        )}
        className={cn(
          controlBase,
          "h-12",
          error ? "border-garnet" : "border-stroke",
        )}
        {...input}
      />
    </Shell>
  );
}

type SelectFieldProps = FieldShell &
  Omit<ComponentProps<"select">, "className"> & { children: ReactNode };

export function SelectField({
  label,
  hint,
  error,
  optionalLabel,
  className,
  id: givenId,
  children,
  ...select
}: SelectFieldProps) {
  const autoId = useId();
  const id = givenId ?? autoId;
  return (
    <Shell
      id={id}
      label={label}
      hint={hint}
      error={error}
      optionalLabel={optionalLabel}
      className={className}
    >
      <div className="relative">
        <select
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(
            hint && !error && `${id}-hint`,
            error && `${id}-error`,
          )}
          className={cn(
            controlBase,
            "h-12 appearance-none pe-11",
            error ? "border-garnet" : "border-stroke",
          )}
          {...select}
        >
          {children}
        </select>
        <Icon
          name="chevronDown"
          size={18}
          className="pointer-events-none absolute end-4 top-1/2 -translate-y-1/2 text-taupe"
        />
      </div>
    </Shell>
  );
}

type CheckProps = { label: string; hint?: string; className?: string } & Omit<
  ComponentProps<"input">,
  "type" | "className"
>;

/** A checkbox with its label to the side; the whole row is the click target. */
export function CheckboxField({
  label,
  hint,
  className,
  id: givenId,
  ...input
}: CheckProps) {
  const autoId = useId();
  const id = givenId ?? autoId;
  return (
    <div className={cn("flex items-start gap-3", className)}>
      <span className="relative mt-0.5 inline-flex size-5 shrink-0">
        <input
          id={id}
          type="checkbox"
          aria-describedby={hint ? `${id}-hint` : undefined}
          className="peer size-5 appearance-none rounded-[var(--radius-control)] border border-stroke bg-ivory checked:border-onyx checked:bg-onyx focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-ink"
          {...input}
        />
        <Icon
          name="check"
          size={16}
          className="pointer-events-none absolute inset-0.5 text-pearl opacity-0 peer-checked:opacity-100"
        />
      </span>
      <span className="flex flex-col gap-0.5">
        <label htmlFor={id} className="text-[0.9375rem] text-onyx">
          {label}
        </label>
        {hint && (
          <span id={`${id}-hint`} className="text-sm text-taupe">
            {hint}
          </span>
        )}
      </span>
    </div>
  );
}

type TextAreaFieldProps = FieldShell &
  Omit<ComponentProps<"textarea">, "className">;

export function TextAreaField({
  label,
  hint,
  error,
  optionalLabel,
  className,
  id: givenId,
  ...textarea
}: TextAreaFieldProps) {
  const autoId = useId();
  const id = givenId ?? autoId;
  return (
    <Shell
      id={id}
      label={label}
      hint={hint}
      error={error}
      optionalLabel={optionalLabel}
      className={className}
    >
      <textarea
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(
          hint && !error && `${id}-hint`,
          error && `${id}-error`,
        )}
        className={cn(
          controlBase,
          "min-h-36 py-3 leading-relaxed",
          error ? "border-garnet" : "border-stroke",
        )}
        {...textarea}
      />
    </Shell>
  );
}
