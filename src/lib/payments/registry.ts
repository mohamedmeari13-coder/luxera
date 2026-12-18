import "server-only";
import { and, asc, eq } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import type { ProviderEnvironment } from "@/db/schema/_shared";
import { env } from "@/lib/env";
import type { CurrencyCode } from "@/lib/money/currencies";
import {
  providerCapabilities,
  type PaymentMethod,
  type ProviderCode,
} from "./capabilities";
import type { Fetcher } from "./http";
import { readKeys, type KeyStatus } from "./keys";
import { cardcomAdapter } from "./providers/cardcom";
import { growAdapter, growName, israeliMobile } from "./providers/grow";
import { paypalAdapter } from "./providers/paypal";
import { payplusAdapter } from "./providers/payplus";
import { stripeAdapter } from "./providers/stripe";
import { tranzilaAdapter } from "./providers/tranzila";
import type { PaymentAdapter } from "./types";

/** The mode this server takes payments in. Staging and developer machines are always "test". */
export const paymentMode = (): ProviderEnvironment => env().PAYMENTS_MODE;

const fetcher: Fetcher = (input, init) => fetch(input, init);

/** Builds the adapter for a provider from its keys for this mode, or null without keys. */
export function adapterFor(
  code: ProviderCode,
  mode: ProviderEnvironment = paymentMode(),
  keys: KeyStatus = readKeys(code, mode),
): PaymentAdapter | null {
  const k = keys.keys;
  if (!k) return null;
  switch (code) {
    case "stripe":
      return stripeAdapter(
        { SECRET_KEY: k.SECRET_KEY!, WEBHOOK_SECRET: k.WEBHOOK_SECRET! },
        mode,
        fetcher,
      );
    case "paypal":
      return paypalAdapter(
        {
          CLIENT_ID: k.CLIENT_ID!,
          CLIENT_SECRET: k.CLIENT_SECRET!,
          WEBHOOK_ID: k.WEBHOOK_ID!,
        },
        mode,
        fetcher,
      );
    case "payplus":
      return payplusAdapter(
        {
          API_KEY: k.API_KEY!,
          SECRET_KEY: k.SECRET_KEY!,
          PAYMENT_PAGE_UID: k.PAYMENT_PAGE_UID!,
        },
        mode,
        fetcher,
      );
    case "cardcom":
      return cardcomAdapter(
        {
          TERMINAL_NUMBER: k.TERMINAL_NUMBER!,
          API_NAME: k.API_NAME!,
          API_PASSWORD: k.API_PASSWORD,
        },
        fetcher,
      );
    case "tranzila":
      return tranzilaAdapter(
        {
          TERMINAL_NAME: k.TERMINAL_NAME!,
          APP_KEY: k.APP_KEY!,
          SECRET: k.SECRET!,
          HANDSHAKE: k.HANDSHAKE,
        },
        fetcher,
      );
    case "grow":
      return growAdapter(
        { USER_ID: k.USER_ID!, PAGE_CODE: k.PAGE_CODE! },
        mode,
        fetcher,
      );
  }
}

export type ProviderState = {
  code: ProviderCode;
  enabled: boolean;
  /** Keys for this mode are present and well formed. */
  configured: boolean;
  missing: string[];
  problems: string[];
  currencies: CurrencyCode[];
  /** What customers are told they can pay with on the provider's page. */
  methods: PaymentMethod[];
  countries: string[] | null;
  maxInstallments: number;
  sort: number;
};

/** Every provider's state in this mode, for the payment step, the status script and (phase F) admin. */
export async function providerStates(
  db: Database,
  mode: ProviderEnvironment = paymentMode(),
  source?: Record<string, string | undefined>,
): Promise<ProviderState[]> {
  const rows = await db
    .select()
    .from(s.paymentProviders)
    .where(eq(s.paymentProviders.environment, mode))
    .orderBy(asc(s.paymentProviders.sort));
  return rows.map((row) => {
    const code = row.code as ProviderCode;
    const keys = readKeys(code, mode, source);
    const capable = providerCapabilities[code].currencies;
    return {
      code,
      enabled: row.isEnabled,
      configured: keys.keys !== null,
      missing: keys.missing,
      problems: keys.problems,
      currencies: row.supportedCurrencies.filter((c): c is CurrencyCode =>
        (capable as readonly string[]).includes(c),
      ),
      methods: row.supportedMethods.filter((m): m is PaymentMethod =>
        (providerCapabilities[code].methods as readonly string[]).includes(m),
      ),
      countries: row.supportedCountries,
      maxInstallments: Math.max(
        1,
        Math.min(36, row.settings.maxInstallments ?? 1),
      ),
      sort: row.sort,
    };
  });
}

/**
 * Providers a customer may pay with for this order: switched on by the owner, keys present for this
 * mode, the order's currency accepted, the delivery country allowed, and the provider's own rules met
 * (Grow: an Israeli mobile number and a full name).
 */
export async function availableProviders(
  db: Database,
  order: {
    currency: CurrencyCode;
    countryCode: string;
    phone: string | null;
    customerName: string;
  },
  mode: ProviderEnvironment = paymentMode(),
): Promise<ProviderState[]> {
  const states = await providerStates(db, mode);
  return states.filter(
    (state) =>
      state.enabled &&
      state.configured &&
      state.currencies.includes(order.currency) &&
      (state.countries === null ||
        state.countries.includes(order.countryCode)) &&
      (state.code !== "grow" ||
        (israeliMobile(order.phone) !== null &&
          growName(order.customerName) !== null)),
  );
}

/** Switches a provider on or off for one mode (the status script now; admin in phase F). */
export async function setProviderEnabled(
  db: Database,
  code: ProviderCode,
  mode: ProviderEnvironment,
  enabled: boolean,
  changes: {
    currencies?: CurrencyCode[];
    methods?: PaymentMethod[];
    maxInstallments?: number;
  } = {},
): Promise<void> {
  const capable = providerCapabilities[code].currencies;
  const currencies = changes.currencies?.filter((c) => capable.includes(c));
  const methods = changes.methods?.filter((m) =>
    providerCapabilities[code].methods.includes(m),
  );
  const [row] = await db
    .select({ settings: s.paymentProviders.settings })
    .from(s.paymentProviders)
    .where(
      and(
        eq(s.paymentProviders.code, code),
        eq(s.paymentProviders.environment, mode),
      ),
    );
  await db
    .update(s.paymentProviders)
    .set({
      isEnabled: enabled,
      ...(currencies &&
        currencies.length > 0 && { supportedCurrencies: currencies }),
      ...(methods && methods.length > 0 && { supportedMethods: methods }),
      ...(changes.maxInstallments !== undefined && {
        settings: {
          ...(row?.settings ?? {}),
          maxInstallments: Math.max(
            1,
            Math.min(36, Math.trunc(changes.maxInstallments)),
          ),
        },
      }),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(s.paymentProviders.code, code),
        eq(s.paymentProviders.environment, mode),
      ),
    );
}
