import "server-only";
import type { ProviderEnvironment } from "@/db/schema/_shared";
import type { CarrierCode } from "./capabilities";

/*
 * Carrier keys, one separate set per mode (DHL_EXPRESS_TEST_API_KEY is never read in live mode).
 * They come from the server's environment only: never stored in the database, never sent to the
 * browser. Carriers booked by hand (HFD, Israel Post) have no keys.
 */

type KeySpec = {
  name: string;
  required: boolean;
  check?: (value: string) => string | null;
};

const digits = (count: string) => (value: string) =>
  new RegExp(`^\\d{${count}}$`).test(value)
    ? null
    : `should be ${count} digits`;

export const carrierKeySpecs: Record<CarrierCode, readonly KeySpec[]> = {
  dhl_express: [
    { name: "API_KEY", required: true },
    { name: "API_SECRET", required: true },
    { name: "ACCOUNT_NUMBER", required: true, check: digits("9") },
  ],
  ups: [
    { name: "CLIENT_ID", required: true },
    { name: "CLIENT_SECRET", required: true },
    {
      name: "ACCOUNT_NUMBER",
      required: true,
      check: (value) =>
        /^[A-Z0-9]{6}$/i.test(value)
          ? null
          : "should be the 6-character UPS account number",
    },
    {
      name: "TRACK_ALERT",
      required: false,
      check: (value) =>
        value === "true" || value === "false"
          ? null
          : "should be true or false",
    },
  ],
  fedex: [
    { name: "API_KEY", required: true },
    { name: "SECRET_KEY", required: true },
    { name: "ACCOUNT_NUMBER", required: true, check: digits("9") },
    {
      name: "WEBHOOK_TOKEN",
      required: false,
      check: (value) =>
        value.length >= 25 && value.length <= 100
          ? null
          : "should be the 25 to 100 character security token set in FedEx's webhook project",
    },
  ],
  hfd: [],
  israel_post: [],
};

export type CarrierKeyStatus = {
  keys: Record<string, string> | null;
  missing: string[];
  problems: string[];
};

export function carrierVariable(
  code: CarrierCode,
  mode: ProviderEnvironment,
  name: string,
): string {
  return `${code.toUpperCase()}_${mode.toUpperCase()}_${name}`;
}

/** Reads one carrier's keys for one mode. Carriers without an API have none and are always "ready". */
export function readCarrierKeys(
  code: CarrierCode,
  mode: ProviderEnvironment,
  source: Record<string, string | undefined> = process.env,
): CarrierKeyStatus {
  const values: Record<string, string> = {};
  const missing: string[] = [];
  const problems: string[] = [];
  for (const spec of carrierKeySpecs[code]) {
    const variable = carrierVariable(code, mode, spec.name);
    const value = source[variable]?.trim();
    if (!value) {
      if (spec.required) missing.push(variable);
      continue;
    }
    const problem = spec.check?.(value);
    if (problem) problems.push(`${variable} ${problem}`);
    else values[spec.name] = value;
  }
  return {
    keys: missing.length === 0 && problems.length === 0 ? values : null,
    missing,
    problems,
  };
}
