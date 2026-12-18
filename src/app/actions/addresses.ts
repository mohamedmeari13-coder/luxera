"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { isLocale, type Locale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import * as book from "@/lib/account/addresses";
import { getSession } from "@/lib/auth/session";
import { field, type FormState } from "@/lib/forms";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formLocale(formData: FormData): Locale {
  const value = formData.get("locale");
  return typeof value === "string" && isLocale(value) ? value : "en";
}

async function signedIn(locale: Locale) {
  const session = await getSession();
  if (!session)
    redirect(
      `/${locale}/account/sign-in?next=${encodeURIComponent(`/${locale}/account/addresses`)}`,
    );
  return session.customer;
}

export async function saveAddress(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const customer = await signedIn(locale);
  const dict = getDictionary(locale);
  const db = await getDb();
  const { address, fields, values } = book.readAddress(
    formData,
    dict,
    await book.countryRules(db, false),
  );
  const makeDefault = formData.get("makeDefault") === "on";
  if (!address)
    return {
      status: "error",
      fields,
      values: { ...values, makeDefault: makeDefault ? "on" : "" },
    };
  const id = field(formData, "id");
  const result = await book.saveAddress(db, customer.id, address, {
    id: UUID.test(id) ? id : undefined,
    makeDefault,
  });
  if (result.kind === "limit")
    return { status: "error", message: dict.address.limit, values };
  if (result.kind === "missing") redirect(`/${locale}/account/addresses`);
  redirect(`/${locale}/account/addresses?saved=1`);
}

export async function deleteAddress(formData: FormData): Promise<void> {
  const locale = formLocale(formData);
  const customer = await signedIn(locale);
  const id = field(formData, "id");
  if (UUID.test(id)) await book.deleteAddress(await getDb(), customer.id, id);
  redirect(`/${locale}/account/addresses?deleted=1`);
}

export async function makeDefaultAddress(formData: FormData): Promise<void> {
  const locale = formLocale(formData);
  const customer = await signedIn(locale);
  const id = field(formData, "id");
  if (UUID.test(id)) await book.setDefault(await getDb(), customer.id, id);
  refresh();
}
