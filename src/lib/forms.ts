/*
 * What a form's server action sends back: nothing yet, an error (one message and/or one per field),
 * or done. `values` refills the fields after an error (React clears a form once its action ends);
 * passwords are never sent back.
 */
export type FormState = {
  status: "idle" | "error" | "done";
  message?: string;
  fields?: Record<string, string>;
  values?: Record<string, string>;
  /** Extra facts for the page, such as "this account is waiting for its email to be confirmed". */
  flags?: Record<string, boolean>;
  /** Lines shown once and never again, such as new backup codes. */
  lines?: string[];
};

export const idleForm: FormState = { status: "idle" };

/** A trimmed text field, or "" when missing or not text. */
export function field(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value.trim() : "";
}

/** A password field: kept exactly as typed (spaces count). */
export function secret(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;

export function isEmail(value: string): boolean {
  return value.length <= 254 && EMAIL.test(value);
}

/** "+972 50-123 4567" → "+972501234567", or null when it is not an international number. */
export function normalizePhone(value: string): string | null {
  const compact = value.replace(/[\s\-().⁨⁩‎‏]/g, "");
  return /^\+[1-9][0-9]{6,14}$/.test(compact) ? compact : null;
}
