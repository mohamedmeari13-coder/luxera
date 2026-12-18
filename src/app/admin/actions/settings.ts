"use server";

import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import * as s from "@/db/schema";
import type { ProviderEnvironment } from "@/db/schema/_shared";
import { auditStaff } from "@/lib/audit";
import { guarded } from "@/lib/admin/guard";
import {
  flag,
  list,
  moneyMinor,
  optional,
  text,
  wholeNumber,
} from "@/lib/admin/parse";
import {
  SettingsRefused,
  saveBrandName,
  saveMethod,
  saveProvider,
  setZoneActive,
  switchCarrier,
} from "@/lib/admin/settings";
import type { FormState } from "@/lib/forms";
import type { ProviderCode } from "@/lib/payments/capabilities";
import { isProviderCode } from "@/lib/payments/core";
import { isCarrierCode, type CarrierCode } from "@/lib/shipping/capabilities";
import { saveBox, saveOrigin } from "@/lib/shipping/core";

const isMode = (value: string): value is ProviderEnvironment =>
  value === "test" || value === "live";

export async function providerAction(
  code: ProviderCode,
  mode: ProviderEnvironment,
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  return guarded("settings.payments", async (member) => {
    if (!isProviderCode(code) || !isMode(mode))
      throw new SettingsRefused("Unknown provider.");
    await saveProvider(
      await getDb(),
      code,
      mode,
      {
        enabled: flag(formData, "enabled"),
        currencies: list(formData, "currency"),
        methods: list(formData, "method"),
        maxInstallments:
          wholeNumber(formData, "installments", "instalments", { min: 1 }) ?? 1,
      },
      member.id,
    );
    return "Saved.";
  });
}

export async function carrierAction(
  code: CarrierCode,
  mode: ProviderEnvironment,
  enabled: boolean,
  ..._: [FormState, FormData]
): Promise<FormState> {
  return guarded("settings.shipping", async (member) => {
    if (!isCarrierCode(code) || !isMode(mode))
      throw new SettingsRefused("Unknown carrier.");
    await switchCarrier(await getDb(), code, mode, enabled, member.id);
    return enabled ? "Switched on." : "Switched off.";
  });
}

export async function originAction(
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  return guarded("settings.shipping", async (member) => {
    const origin = {
      name: text(formData, "name"),
      company: optional(formData, "company") ?? undefined,
      phone: text(formData, "phone").replace(/[\s-]/g, ""),
      email: optional(formData, "email") ?? undefined,
      line1: text(formData, "line1"),
      line2: optional(formData, "line2") ?? undefined,
      city: text(formData, "city"),
      region: optional(formData, "region") ?? undefined,
      postalCode: optional(formData, "postalCode") ?? undefined,
      countryCode: text(formData, "countryCode").toUpperCase(),
    };
    const db = await getDb();
    try {
      await saveOrigin(db, origin);
    } catch (error) {
      if (error instanceof Error && error.name === "ShippingRefused")
        throw new SettingsRefused(error.message);
      throw error;
    }
    await auditStaff(db, {
      action: "settings.store_address",
      actorUserId: member.id,
      entityType: "setting",
      entityId: "shipping.origin",
      after: { city: origin.city, countryCode: origin.countryCode },
    });
    return "Store address saved.";
  });
}

export async function boxAction(
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  return guarded("settings.shipping", async (member) => {
    const box = {
      lengthMm: wholeNumber(formData, "lengthMm", "the length", { min: 1 })!,
      widthMm: wholeNumber(formData, "widthMm", "the width", { min: 1 })!,
      heightMm: wholeNumber(formData, "heightMm", "the height", { min: 1 })!,
      weightGrams: wholeNumber(formData, "weightGrams", "the weight", {
        min: 1,
      })!,
    };
    const db = await getDb();
    try {
      await saveBox(db, box);
    } catch (error) {
      if (error instanceof Error && error.name === "ShippingRefused")
        throw new SettingsRefused(error.message);
      throw error;
    }
    await auditStaff(db, {
      action: "settings.box",
      actorUserId: member.id,
      entityType: "setting",
      entityId: "shipping.box",
      after: box,
    });
    return "Box saved.";
  });
}

export async function zoneAction(
  zoneId: string,
  active: boolean,
  ..._: [FormState, FormData]
): Promise<FormState> {
  return guarded("settings.shipping", async (member) => {
    await setZoneActive(await getDb(), zoneId, active, member.id);
    return active ? "Zone switched on." : "Zone switched off.";
  });
}

export async function methodAction(
  methodId: string,
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  return guarded("settings.shipping", async (member) => {
    const db = await getDb();
    const [method] = await db
      .select({ currency: s.shippingMethods.currencyCode })
      .from(s.shippingMethods)
      .where(eq(s.shippingMethods.id, methodId));
    const currency = method?.currency ?? "ILS";
    await saveMethod(
      db,
      methodId,
      {
        isActive: flag(formData, "isActive"),
        priceMinor: formData.has("price")
          ? moneyMinor(text(formData, "price"), currency, "the price")
          : null,
        freeOverMinor: formData.has("freeOver")
          ? moneyMinor(
              text(formData, "freeOver"),
              currency,
              "free delivery over",
            )
          : null,
        minDays: wholeNumber(formData, "minDays", "the fewest days", {
          optional: true,
          min: 0,
        }),
        maxDays: wholeNumber(formData, "maxDays", "the most days", {
          optional: true,
          min: 0,
        }),
        incoterm:
          text(formData, "incoterm") === "DDP"
            ? "DDP"
            : text(formData, "incoterm") === "DAP"
              ? "DAP"
              : undefined,
      },
      member.id,
    );
    return "Saved.";
  });
}

export async function brandAction(
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  return guarded("settings.store", async (member) => {
    await saveBrandName(await getDb(), text(formData, "name"), member.id);
    return "Saved. The new name shows in the shop and in emails.";
  });
}
