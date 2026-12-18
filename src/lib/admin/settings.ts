import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import type { ProviderEnvironment } from "@/db/schema/_shared";
import { auditStaff } from "@/lib/audit";
import type { CurrencyCode } from "@/lib/money/currencies";
import {
  providerCapabilities,
  type PaymentMethod,
  type ProviderCode,
} from "@/lib/payments/capabilities";
import { readKeys } from "@/lib/payments/keys";
import { setProviderEnabled } from "@/lib/payments/registry";
import {
  carrierCapabilities,
  type CarrierCode,
} from "@/lib/shipping/capabilities";
import { readCarrierKeys } from "@/lib/shipping/keys";
import { setCarrierEnabled } from "@/lib/shipping/registry";

/*
 * Settings staff change in the panel. Keys never pass through here: they live in the server's
 * settings, and the panel only shows which are missing, by name. A provider or carrier that needs
 * keys can be switched on only once its keys for that mode are on the server.
 */

export class SettingsRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SettingsRefused";
  }
}

export async function saveProvider(
  db: Database,
  code: ProviderCode,
  mode: ProviderEnvironment,
  input: {
    enabled: boolean;
    currencies: string[];
    methods: string[];
    maxInstallments: number;
  },
  actorUserId: string,
): Promise<void> {
  const capable = providerCapabilities[code];
  const currencies = input.currencies.filter((c): c is CurrencyCode =>
    (capable.currencies as readonly string[]).includes(c),
  );
  const methods = input.methods.filter((m): m is PaymentMethod =>
    (capable.methods as readonly string[]).includes(m),
  );
  if (currencies.length === 0)
    throw new SettingsRefused(
      "Choose at least one currency this provider takes.",
    );
  if (methods.length === 0)
    throw new SettingsRefused("Choose at least one way to pay.");
  if (
    !Number.isInteger(input.maxInstallments) ||
    input.maxInstallments < 1 ||
    input.maxInstallments > 36
  )
    throw new SettingsRefused("Instalments are a whole number from 1 to 36.");
  if (input.enabled) {
    const keys = readKeys(code, mode);
    if (!keys.keys)
      throw new SettingsRefused(
        `Its ${mode} keys are not on this server yet (${[...keys.missing, ...keys.problems].join("; ")}). They go in the server settings; then switch it on.`,
      );
  }
  const [before] = await db
    .select()
    .from(s.paymentProviders)
    .where(
      and(
        eq(s.paymentProviders.code, code),
        eq(s.paymentProviders.environment, mode),
      ),
    );
  if (!before)
    throw new SettingsRefused("This provider is not set up in the database.");
  await setProviderEnabled(db, code, mode, input.enabled, {
    currencies,
    methods,
    maxInstallments: input.maxInstallments,
  });
  await auditStaff(db, {
    action: "settings.payment_provider",
    actorUserId,
    entityType: "payment_provider",
    entityId: `${code}:${mode}`,
    before: {
      enabled: before.isEnabled,
      currencies: before.supportedCurrencies,
      methods: before.supportedMethods,
      maxInstallments: before.settings.maxInstallments ?? 1,
    },
    after: {
      enabled: input.enabled,
      currencies,
      methods,
      maxInstallments: input.maxInstallments,
    },
  });
}

export async function switchCarrier(
  db: Database,
  code: CarrierCode,
  mode: ProviderEnvironment,
  enabled: boolean,
  actorUserId: string,
): Promise<void> {
  const capabilities = carrierCapabilities[code];
  if (enabled && capabilities.booking === "api") {
    const keys = readCarrierKeys(code, mode);
    if (!keys.keys)
      throw new SettingsRefused(
        `${capabilities.name}'s ${mode} keys are not on this server yet (${[...keys.missing, ...keys.problems].join("; ")}). They go in the server settings; then switch it on.`,
      );
  }
  await setCarrierEnabled(db, code, mode, enabled);
  await auditStaff(db, {
    action: "settings.carrier",
    actorUserId,
    entityType: "carrier",
    entityId: `${code}:${mode}`,
    after: { enabled },
  });
}

export async function deliveryZones(db: Database) {
  const [zones, countries, methods] = await Promise.all([
    db.select().from(s.shippingZones).orderBy(asc(s.shippingZones.sort)),
    db.select().from(s.shippingZoneCountries),
    db
      .select()
      .from(s.shippingMethods)
      .orderBy(asc(s.shippingMethods.sort), asc(s.shippingMethods.code)),
  ]);
  return zones.map((zone) => ({
    ...zone,
    countries: countries
      .filter((row) => row.zoneId === zone.id)
      .map((row) => row.countryCode)
      .sort(),
    methods: methods.filter((method) => method.zoneId === zone.id),
  }));
}

export async function setZoneActive(
  db: Database,
  zoneId: string,
  active: boolean,
  actorUserId: string,
): Promise<void> {
  const rows = await db
    .update(s.shippingZones)
    .set({ isActive: active, updatedAt: sql`now()` })
    .where(eq(s.shippingZones.id, zoneId))
    .returning({ code: s.shippingZones.code });
  if (rows.length === 0) throw new SettingsRefused("There is no such zone.");
  await auditStaff(db, {
    action: "settings.zone",
    actorUserId,
    entityType: "shipping_zone",
    entityId: zoneId,
    after: { active },
  });
}

/**
 * A delivery method's own settings. A store rate has a price, an optional free-delivery threshold
 * and the delivery days the owner promises; a carrier price only has its switch (the carrier gives
 * the price and dates).
 */
export async function saveMethod(
  db: Database,
  methodId: string,
  input: {
    isActive: boolean;
    priceMinor: number | null;
    freeOverMinor: number | null;
    minDays: number | null;
    maxDays: number | null;
    /** Who pays import duties on deliveries abroad: the customer (DAP) or the store (DDP). */
    incoterm?: "DAP" | "DDP";
  },
  actorUserId: string,
): Promise<void> {
  const [method] = await db
    .select()
    .from(s.shippingMethods)
    .where(eq(s.shippingMethods.id, methodId));
  if (!method) throw new SettingsRefused("There is no such delivery method.");
  if (method.rateSource === "carrier") {
    await db
      .update(s.shippingMethods)
      .set({ isActive: input.isActive, updatedAt: sql`now()` })
      .where(eq(s.shippingMethods.id, methodId));
  } else {
    if (input.priceMinor === null || input.priceMinor < 0)
      throw new SettingsRefused(
        "Enter the delivery price (0 for free delivery).",
      );
    if (input.freeOverMinor !== null && input.freeOverMinor <= 0)
      throw new SettingsRefused(
        "Free delivery over an amount needs an amount above 0, or leave it empty.",
      );
    if ((input.minDays === null) !== (input.maxDays === null))
      throw new SettingsRefused(
        "Give both the fewest and the most delivery days, or neither.",
      );
    if (
      input.minDays !== null &&
      input.maxDays !== null &&
      input.minDays > input.maxDays
    )
      throw new SettingsRefused(
        "The fewest days cannot be more than the most days.",
      );
    if (input.maxDays !== null && input.maxDays > 60)
      throw new SettingsRefused("Delivery days go up to 60.");
    await db
      .update(s.shippingMethods)
      .set({
        isActive: input.isActive,
        priceMinor: input.priceMinor,
        freeOverMinor: input.freeOverMinor,
        minDeliveryDays: input.minDays,
        maxDeliveryDays: input.maxDays,
        ...(input.incoterm && { incoterm: input.incoterm }),
        updatedAt: sql`now()`,
      })
      .where(eq(s.shippingMethods.id, methodId));
  }
  await auditStaff(db, {
    action: "settings.delivery_method",
    actorUserId,
    entityType: "shipping_method",
    entityId: methodId,
    before: {
      isActive: method.isActive,
      priceMinor: method.priceMinor,
      freeOverMinor: method.freeOverMinor,
      minDays: method.minDeliveryDays,
      maxDays: method.maxDeliveryDays,
      incoterm: method.incoterm,
    },
    after: input,
  });
}

export async function saveBrandName(
  db: Database,
  name: string,
  actorUserId: string,
): Promise<void> {
  const clean = name.trim().replace(/\s+/g, " ");
  if (!clean) throw new SettingsRefused("Enter the store's name.");
  if (clean.length > 40)
    throw new SettingsRefused("Keep the name to 40 characters.");
  const [before] = await db
    .select({ value: s.systemSettings.value })
    .from(s.systemSettings)
    .where(eq(s.systemSettings.key, "brand"));
  await db
    .insert(s.systemSettings)
    .values({ key: "brand", value: { name: clean } })
    .onConflictDoUpdate({
      target: s.systemSettings.key,
      set: { value: { name: clean }, updatedAt: sql`now()` },
    });
  await auditStaff(db, {
    action: "settings.brand",
    actorUserId,
    entityType: "setting",
    entityId: "brand",
    before: (before?.value as Record<string, unknown> | undefined) ?? undefined,
    after: { name: clean },
  });
}

/** What the store runs on, for the settings overview (changed in phase G). */
export async function storeFacts(db: Database) {
  const [currencies, rates, countries, taxRules] = await Promise.all([
    db.select().from(s.currencies).orderBy(asc(s.currencies.sort)),
    db
      .selectDistinctOn([s.exchangeRates.quoteCurrency], {
        quote: s.exchangeRates.quoteCurrency,
        base: s.exchangeRates.baseCurrency,
        rate: s.exchangeRates.rate,
        source: s.exchangeRates.source,
        validFrom: s.exchangeRates.validFrom,
      })
      .from(s.exchangeRates)
      .where(sql`${s.exchangeRates.validFrom} <= now()`)
      .orderBy(s.exchangeRates.quoteCurrency, desc(s.exchangeRates.validFrom)),
    db
      .select({
        shipping: sql<number>`count(*) FILTER (WHERE ${s.countries.isShippingEnabled})::int`,
        all: sql<number>`count(*)::int`,
      })
      .from(s.countries),
    db
      .select({
        country: s.taxRules.countryCode,
        name: s.taxRules.name,
        rateBps: s.taxRules.rateBps,
        scheme: s.taxRules.scheme,
        isActive: s.taxRules.isActive,
        reviewedAt: s.taxRules.reviewedAt,
      })
      .from(s.taxRules)
      .orderBy(asc(s.taxRules.countryCode)),
  ]);
  return {
    currencies,
    rates,
    countries: countries[0] ?? { shipping: 0, all: 0 },
    taxRules,
  };
}
