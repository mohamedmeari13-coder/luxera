import { eq, inArray } from "drizzle-orm";
import type { Database } from "../connect";
import * as s from "../schema";

/*
 * Demo delivery for development and review only (the demo seed refuses deployed databases).
 * These are the store's own flat rates ("manual" methods), the kind the owner sets in the admin;
 * checkout labels them as the store's rate and never as a carrier's quote. Abroad there are also
 * carrier methods (DHL Express, UPS, FedEx): they have no price of their own and appear at checkout
 * only once that carrier is switched on with keys and its rate API has priced the parcel.
 */

const EUROPE = [
  "AT",
  "BE",
  "DE",
  "ES",
  "FR",
  "GR",
  "IE",
  "IT",
  "LU",
  "NL",
  "PT",
];

type DemoMethod = {
  code: string;
  kind: "standard" | "express";
  name: { en: string; ar: string; he: string };
  currency: "ILS" | "EUR" | "GBP";
  priceMinor: number;
  freeOverMinor?: number;
  days: [number, number];
};

const standard = {
  en: "Standard delivery",
  ar: "توصيل عادي",
  he: "משלוח רגיל",
};
const express = { en: "Express delivery", ar: "توصيل سريع", he: "משלוח מהיר" };

const zones: Array<{
  code: string;
  name: { en: string; ar: string; he: string };
  countries: string[];
  methods: DemoMethod[];
}> = [
  {
    code: "demo_israel",
    name: { en: "Israel", ar: "إسرائيل", he: "ישראל" },
    countries: ["IL"],
    methods: [
      {
        code: "demo_standard",
        kind: "standard",
        name: standard,
        currency: "ILS",
        priceMinor: 2990,
        freeOverMinor: 40000,
        days: [2, 4],
      },
      {
        code: "demo_express",
        kind: "express",
        name: express,
        currency: "ILS",
        priceMinor: 4900,
        days: [1, 2],
      },
    ],
  },
  {
    code: "demo_europe",
    name: { en: "Europe", ar: "أوروبا", he: "אירופה" },
    countries: EUROPE,
    methods: [
      {
        code: "demo_standard",
        kind: "standard",
        name: standard,
        currency: "EUR",
        priceMinor: 1500,
        freeOverMinor: 25000,
        days: [5, 9],
      },
    ],
  },
  {
    code: "demo_uk",
    name: { en: "United Kingdom", ar: "المملكة المتحدة", he: "בריטניה" },
    countries: ["GB"],
    methods: [
      {
        code: "demo_standard",
        kind: "standard",
        name: standard,
        currency: "GBP",
        priceMinor: 1200,
        days: [4, 8],
      },
    ],
  },
];

/** Methods priced live by a carrier, offered abroad. Brand and service names stay as the carriers write them. */
const carrierMethods: Array<{
  code: string;
  name: { en: string };
  carrier: "dhl_express" | "ups" | "fedex";
  service: string;
}> = [
  {
    code: "demo_dhl_express",
    name: { en: "DHL Express Worldwide" },
    carrier: "dhl_express",
    service: "P",
  },
  {
    code: "demo_ups_saver",
    name: { en: "UPS Worldwide Saver" },
    carrier: "ups",
    service: "65",
  },
  {
    code: "demo_fedex_priority",
    name: { en: "FedEx International Priority" },
    carrier: "fedex",
    service: "FEDEX_INTERNATIONAL_PRIORITY",
  },
];
const abroad = ["demo_europe", "demo_uk"];

/** Adds the demo zones and rates once; returns how many zones were added. */
export async function seedDemoShipping(db: Database): Promise<number> {
  return db.transaction(async (tx) => {
    let added = 0;
    for (const [sort, zone] of zones.entries()) {
      const [existing] = await tx
        .select({ id: s.shippingZones.id })
        .from(s.shippingZones)
        .where(eq(s.shippingZones.code, zone.code));
      if (existing) {
        if (abroad.includes(zone.code))
          await addCarrierMethods(tx as unknown as Database, existing.id);
        continue;
      }
      const [row] = await tx
        .insert(s.shippingZones)
        .values({ code: zone.code, name: zone.name, isActive: true, sort })
        .returning({ id: s.shippingZones.id });
      await tx.insert(s.shippingZoneCountries).values(
        zone.countries.map((countryCode) => ({
          zoneId: row!.id,
          countryCode,
        })),
      );
      await tx.insert(s.shippingMethods).values(
        zone.methods.map((method, index) => ({
          zoneId: row!.id,
          code: method.code,
          name: method.name,
          kind: method.kind,
          rateSource: "manual" as const,
          currencyCode: method.currency,
          priceMinor: method.priceMinor,
          freeOverMinor: method.freeOverMinor ?? null,
          minDeliveryDays: method.days[0],
          maxDeliveryDays: method.days[1],
          isActive: true,
          sort: index,
        })),
      );
      if (abroad.includes(zone.code))
        await addCarrierMethods(tx as unknown as Database, row!.id);
      await tx
        .update(s.countries)
        .set({ isShippingEnabled: true })
        .where(inArray(s.countries.code, zone.countries));
      added++;
    }
    return added;
  });
}

async function addCarrierMethods(db: Database, zoneId: string) {
  await db
    .insert(s.shippingMethods)
    .values(
      carrierMethods.map((method, index) => ({
        zoneId,
        code: method.code,
        name: method.name,
        kind: "express" as const,
        rateSource: "carrier" as const,
        carrierCode: method.carrier,
        carrierService: method.service,
        incoterm: "DAP" as const,
        isActive: true,
        sort: 10 + index,
      })),
    )
    .onConflictDoNothing();
}
