import type { ProviderEnvironment } from "@/db/schema/_shared";
import { morningAdapter } from "./morning";
import type { InvoiceAdapter } from "./types";

/*
 * Morning's API keys, one pair per mode, read from the server's settings only (.env.local on a
 * developer machine, the host's settings when deployed). Documents follow the payment's mode: a
 * test payment gets a sandbox document, a live payment a real one.
 */

export const morningVariables = (mode: ProviderEnvironment) =>
  [
    `MORNING_${mode.toUpperCase()}_CLIENT_ID`,
    `MORNING_${mode.toUpperCase()}_CLIENT_SECRET`,
  ] as const;

export function morningKeys(
  mode: ProviderEnvironment,
  source: Record<string, string | undefined> = process.env,
): {
  keys: { clientId: string; clientSecret: string } | null;
  missing: string[];
} {
  const [idName, secretName] = morningVariables(mode);
  const clientId = source[idName]?.trim();
  const clientSecret = source[secretName]?.trim();
  const missing = [
    ...(clientId ? [] : [idName]),
    ...(clientSecret ? [] : [secretName]),
  ];
  return {
    keys: clientId && clientSecret ? { clientId, clientSecret } : null,
    missing,
  };
}

export type InvoiceResolver = (
  mode: ProviderEnvironment,
) => InvoiceAdapter | null;

const built = new Map<ProviderEnvironment, InvoiceAdapter>();

/** The adapter for a mode, built from this server's keys; null while they are missing. */
export const invoiceResolver: InvoiceResolver = (mode) => {
  const { keys } = morningKeys(mode);
  if (!keys) return null;
  let adapter = built.get(mode);
  if (!adapter) {
    adapter = morningAdapter({ mode, ...keys });
    built.set(mode, adapter);
  }
  return adapter;
};
