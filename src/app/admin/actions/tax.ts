"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/db";
import * as s from "@/db/schema";
import { guarded } from "@/lib/admin/guard";
import { flag, optional, text } from "@/lib/admin/parse";
import {
  TaxRefused,
  deleteTaxRule,
  reviewTaxRule,
  saveBusiness,
  saveTaxRule,
  setInvoicing,
  setPricesIncludeTax,
  setTaxRuleActive,
  type TaxRuleInput,
} from "@/lib/admin/tax";
import type { FormState } from "@/lib/forms";
import type { TaxClass, TaxScheme } from "@/lib/tax/engine";

type Rest = [FormState, FormData];

/** "18" or "17.5" percent → basis points. */
function percent(raw: string): number {
  const clean = raw.replace(/[\s%]/g, "");
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(clean) || Number(clean) > 100)
    throw new TaxRefused("Write the rate as a percentage, such as 18 or 7.5.");
  return Math.round(Number(clean) * 100);
}

function ruleInput(formData: FormData): TaxRuleInput {
  const where = text(formData, "where");
  const [kind, code] = where.split(":");
  if (!code || (kind !== "country" && kind !== "market"))
    throw new TaxRefused("Choose where the rule applies.");
  const taxClass = text(formData, "taxClass") as TaxClass;
  if (!(s.taxClasses as readonly string[]).includes(taxClass))
    throw new TaxRefused("Choose the kind of goods.");
  const scheme = text(formData, "scheme") as TaxScheme;
  if (!(s.taxSchemes as readonly string[]).includes(scheme))
    throw new TaxRefused("Choose the tax scheme.");
  return {
    scope: kind === "country" ? { country: code } : { market: code },
    taxClass,
    rateBps: percent(text(formData, "rate")),
    scheme,
    name: {
      en: text(formData, "name_en"),
      ar: text(formData, "name_ar"),
      he: text(formData, "name_he"),
    },
    appliesToShipping: flag(formData, "appliesToShipping"),
    validFrom: text(formData, "validFrom"),
    validTo: optional(formData, "validTo"),
    notes: optional(formData, "notes"),
  };
}

export async function saveTaxRuleAction(
  id: string | null,
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  let created: string | null = null;
  const result = await guarded("settings.tax", async (member) => {
    const db = await getDb();
    if (id) return saveTaxRule(db, id, ruleInput(formData), member.id);
    created = await saveTaxRule(db, null, ruleInput(formData), member.id);
    return "Rule added. It stays off until it is checked.";
  });
  if (created) redirect(`/admin/settings/tax/rules/${created}`);
  return result;
}

export async function reviewTaxRuleAction(id: string, ..._: Rest) {
  return guarded("settings.tax", async (member) => {
    await reviewTaxRule(await getDb(), id, member.id);
    return "Recorded as checked. It can be switched on now.";
  });
}

export async function switchTaxRuleAction(
  id: string,
  active: boolean,
  ..._: Rest
) {
  return guarded("settings.tax", async (member) => {
    await setTaxRuleActive(await getDb(), id, active, member.id);
    return active
      ? "Switched on: checkout charges it from now."
      : "Switched off.";
  });
}

export async function deleteTaxRuleAction(id: string, ..._: Rest) {
  let deleted = false;
  const result = await guarded("settings.tax", async (member) => {
    await deleteTaxRule(await getDb(), id, member.id);
    deleted = true;
  });
  if (deleted) redirect("/admin/settings/tax");
  return result;
}

export async function businessAction(
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  const raw = {
    legalName: text(formData, "legalName"),
    taxId: text(formData, "taxId").replace(/\s/g, ""),
    line1: text(formData, "line1"),
    city: text(formData, "city"),
    postalCode: text(formData, "postalCode"),
    countryCode: text(formData, "countryCode").toUpperCase(),
    vatRegistered: text(formData, "dealer") === "registered",
    iossNumber: text(formData, "iossNumber").replace(/\s/g, "").toUpperCase(),
    ukVatNumber: text(formData, "ukVatNumber").replace(/\s/g, "").toUpperCase(),
  };
  const values = Object.fromEntries(
    Object.entries(raw).map(([key, value]) => [key, String(value)]),
  );
  return guarded("settings.tax", async (member) => {
    const saved = await saveBusiness(await getDb(), raw, member.id);
    if (!saved.ok)
      return {
        status: "error",
        message: `${Object.values(saved.fields).join(". ")}.`,
        fields: saved.fields,
        values: { ...values, dealer: text(formData, "dealer") },
      };
    return "Business details saved.";
  });
}

export async function invoicingAction(enabled: boolean, ..._: Rest) {
  return guarded("settings.tax", async (member) => {
    await setInvoicing(await getDb(), enabled, member.id);
    return enabled
      ? "Tax documents switched on: each order paid from now gets its invoice from Morning."
      : "Tax documents switched off.";
  });
}

export async function pricesIncludeTaxAction(
  market: string,
  include: boolean,
  ..._: Rest
) {
  return guarded("settings.tax", async (member) => {
    await setPricesIncludeTax(await getDb(), market, include, member.id);
    return include
      ? "Prices in this market now include tax."
      : "Tax is now added on top of prices in this market.";
  });
}
