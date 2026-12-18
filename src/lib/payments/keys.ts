import "server-only";
import type { ProviderEnvironment } from "@/db/schema/_shared";
import type { ProviderCode } from "./capabilities";

/*
 * Provider keys, one separate set per mode: STRIPE_TEST_SECRET_KEY is never read in live mode and
 * STRIPE_LIVE_SECRET_KEY never in test mode. They are read from the server's environment only
 * (.env.local on a developer machine, the host's settings screen when deployed), never stored in
 * the database and never sent to the browser.
 */

type KeySpec = {
  /** Environment variable suffix, e.g. SECRET_KEY → STRIPE_TEST_SECRET_KEY. */
  name: string;
  /** Needed to take payments. Optional keys switch on extras (refunds, the Tranzila handshake). */
  required: boolean;
  /** A check on the value's shape, returning a problem in words or null. */
  check?: (value: string, mode: ProviderEnvironment) => string | null;
};

const stripeKey = (value: string, mode: ProviderEnvironment) =>
  new RegExp(`^(sk|rk)_${mode}_`).test(value)
    ? null
    : `is not a ${mode} secret key (it should start with sk_${mode}_)`;

export const keySpecs: Record<ProviderCode, readonly KeySpec[]> = {
  stripe: [
    { name: "SECRET_KEY", required: true, check: stripeKey },
    {
      name: "WEBHOOK_SECRET",
      required: true,
      check: (value) =>
        value.startsWith("whsec_") ? null : "should start with whsec_",
    },
  ],
  paypal: [
    { name: "CLIENT_ID", required: true },
    { name: "CLIENT_SECRET", required: true },
    { name: "WEBHOOK_ID", required: true },
  ],
  payplus: [
    { name: "API_KEY", required: true },
    { name: "SECRET_KEY", required: true },
    { name: "PAYMENT_PAGE_UID", required: true },
  ],
  cardcom: [
    {
      name: "TERMINAL_NUMBER",
      required: true,
      check: (value) => (/^\d{1,9}$/.test(value) ? null : "should be digits"),
    },
    { name: "API_NAME", required: true },
    { name: "API_PASSWORD", required: false },
  ],
  tranzila: [
    {
      name: "TERMINAL_NAME",
      required: true,
      check: (value) =>
        /^[A-Za-z0-9_]{1,40}$/.test(value)
          ? null
          : "should be the terminal name (letters and digits)",
    },
    { name: "APP_KEY", required: true },
    { name: "SECRET", required: true },
    {
      name: "HANDSHAKE",
      required: false,
      check: (value) =>
        value === "true" || value === "false"
          ? null
          : "should be true or false",
    },
  ],
  grow: [
    { name: "USER_ID", required: true },
    { name: "PAGE_CODE", required: true },
  ],
};

export type KeyStatus = {
  /** Values by suffix (SECRET_KEY …), only when every required key is present and well formed. */
  keys: Record<string, string> | null;
  missing: string[];
  problems: string[];
};

export function variableName(
  code: ProviderCode,
  mode: ProviderEnvironment,
  name: string,
): string {
  return `${code.toUpperCase()}_${mode.toUpperCase()}_${name}`;
}

/** Reads one provider's keys for one mode. `source` is replaceable for tests. */
export function readKeys(
  code: ProviderCode,
  mode: ProviderEnvironment,
  source: Record<string, string | undefined> = process.env,
): KeyStatus {
  const values: Record<string, string> = {};
  const missing: string[] = [];
  const problems: string[] = [];
  for (const spec of keySpecs[code]) {
    const variable = variableName(code, mode, spec.name);
    const value = source[variable]?.trim();
    if (!value) {
      if (spec.required) missing.push(variable);
      continue;
    }
    const problem = spec.check?.(value, mode);
    if (problem) problems.push(`${variable} ${problem}`);
    else values[spec.name] = value;
  }
  return {
    keys: missing.length === 0 && problems.length === 0 ? values : null,
    missing,
    problems,
  };
}
