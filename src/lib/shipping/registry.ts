import "server-only";
import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { carrierCodes } from "@/db/schema/shipping";
import type { ProviderEnvironment } from "@/db/schema/_shared";
import { env } from "@/lib/env";
import {
  carrierCapabilities,
  type CarrierCapabilities,
  type CarrierCode,
} from "./capabilities";
import { dhlExpressAdapter } from "./carriers/dhl-express";
import { fedexAdapter } from "./carriers/fedex";
import { upsAdapter } from "./carriers/ups";
import type { Fetcher } from "./http";
import { readCarrierKeys, type CarrierKeyStatus } from "./keys";
import type { CarrierAdapter } from "./types";

/** The mode this server ships in. Staging and developer machines are always "test". */
export const shippingMode = (): ProviderEnvironment => env().SHIPPING_MODE;

const fetcher: Fetcher = (input, init) => fetch(input, init);

/** The adapter for a connected carrier from its keys for this mode; null without keys or API. */
export function carrierAdapterFor(
  code: CarrierCode,
  mode: ProviderEnvironment = shippingMode(),
  keys: CarrierKeyStatus = readCarrierKeys(code, mode),
): CarrierAdapter | null {
  const k = keys.keys;
  if (!k || carrierCapabilities[code].booking !== "api") return null;
  switch (code) {
    case "dhl_express":
      return dhlExpressAdapter(
        {
          API_KEY: k.API_KEY!,
          API_SECRET: k.API_SECRET!,
          ACCOUNT_NUMBER: k.ACCOUNT_NUMBER!,
        },
        mode,
        fetcher,
      );
    case "ups":
      return upsAdapter(
        {
          CLIENT_ID: k.CLIENT_ID!,
          CLIENT_SECRET: k.CLIENT_SECRET!,
          ACCOUNT_NUMBER: k.ACCOUNT_NUMBER!,
          TRACK_ALERT: k.TRACK_ALERT,
        },
        mode,
        fetcher,
      );
    case "fedex":
      return fedexAdapter(
        {
          API_KEY: k.API_KEY!,
          SECRET_KEY: k.SECRET_KEY!,
          ACCOUNT_NUMBER: k.ACCOUNT_NUMBER!,
          WEBHOOK_TOKEN: k.WEBHOOK_TOKEN,
        },
        mode,
        fetcher,
      );
    default:
      return null;
  }
}

export type CarrierState = {
  code: CarrierCode;
  capabilities: CarrierCapabilities;
  enabled: boolean;
  /** Keys present and well formed (carriers booked by hand need none). */
  configured: boolean;
  missing: string[];
  problems: string[];
};

/** Every carrier's state in this mode, for checkout, the status script and (phase F) admin. */
export async function carrierStates(
  db: Database,
  mode: ProviderEnvironment = shippingMode(),
  source?: Record<string, string | undefined>,
): Promise<CarrierState[]> {
  const rows = await db
    .select({
      code: s.shippingCarriers.code,
      enabled: s.shippingCarriers.isEnabled,
    })
    .from(s.shippingCarriers)
    .where(eq(s.shippingCarriers.environment, mode));
  const enabled = new Map(rows.map((row) => [row.code, row.enabled]));
  return carrierCodes.map((code) => {
    const keys = readCarrierKeys(code, mode, source);
    return {
      code,
      capabilities: carrierCapabilities[code],
      enabled: enabled.get(code) ?? false,
      configured: keys.keys !== null,
      missing: keys.missing,
      problems: keys.problems,
    };
  });
}

/** Switches a carrier on or off for one mode (the shipping script now; admin in phase F). */
export async function setCarrierEnabled(
  db: Database,
  code: CarrierCode,
  mode: ProviderEnvironment,
  enabled: boolean,
): Promise<void> {
  const capabilities = carrierCapabilities[code];
  await db
    .update(s.shippingCarriers)
    .set({
      isEnabled: enabled,
      supportsRates: capabilities.rates,
      supportsLabels: capabilities.labels,
      supportsTracking: capabilities.tracking,
      supportsPickupPoints: capabilities.pickupPoints,
      supportsWebhooks: capabilities.webhooks,
      supportsCancellation: capabilities.cancellation,
    })
    .where(
      and(
        eq(s.shippingCarriers.code, code),
        eq(s.shippingCarriers.environment, mode),
      ),
    );
}
