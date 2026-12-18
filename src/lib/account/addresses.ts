import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import { addresses, countries } from "@/db/schema";
import type { AddressSnapshot } from "@/db/schema/commerce";
import type { Dictionary } from "@/i18n/dictionaries";
import { fill } from "@/i18n/fill";
import { field, normalizePhone } from "@/lib/forms";

export const MAX_ADDRESSES = 10;

const limits = {
  fullName: 100,
  company: 100,
  line1: 120,
  line2: 120,
  city: 80,
  region: 80,
  postalCode: 16,
} as const;

export type CountryRule = { code: string; postalCodeRequired: boolean };

type Text = { account: Dictionary["account"]; address: Dictionary["address"] };

/**
 * Reads and checks a delivery address from a form. `allowed` lists the countries that may be chosen
 * (every country for the address book, only the open ones at checkout).
 */
export function readAddress(
  formData: FormData,
  t: Text,
  allowed: CountryRule[],
): {
  address: AddressSnapshot | null;
  fields: Record<string, string>;
  values: Record<string, string>;
} {
  const values: Record<string, string> = {};
  for (const name of [...Object.keys(limits), "countryCode", "phone"])
    values[name] = field(formData, name);
  const fields: Record<string, string> = {};
  for (const name of ["fullName", "line1", "city"] as const)
    if (!values[name]) fields[name] = t.account.required;
  for (const [name, max] of Object.entries(limits)) {
    if ((values[name] ?? "").length > max)
      fields[name] = fill(t.account.tooLong, { max });
  }
  const country = allowed.find((rule) => rule.code === values.countryCode);
  if (!country) fields.countryCode = t.account.required;
  const postal = values.postalCode ?? "";
  if (country?.postalCodeRequired && !postal)
    fields.postalCode = t.address.postalRequired;
  else if (postal && !/^[\p{L}\p{N}][\p{L}\p{N} -]*$/u.test(postal))
    fields.postalCode = t.address.postalRequired;
  const phone = values.phone ? normalizePhone(values.phone) : null;
  if (values.phone && !phone) fields.phone = t.account.phoneInvalid;
  if (Object.keys(fields).length > 0) return { address: null, fields, values };
  const optional = (value: string | undefined) => (value ? value : undefined);
  return {
    address: {
      fullName: values.fullName!,
      company: optional(values.company),
      line1: values.line1!,
      line2: optional(values.line2),
      city: values.city!,
      region: optional(values.region),
      postalCode: optional(postal.toUpperCase()),
      countryCode: country!.code,
      phone: phone ?? undefined,
    },
    fields,
    values,
  };
}

export async function countryRules(
  db: Database,
  onlyShipping: boolean,
): Promise<CountryRule[]> {
  return db
    .select({
      code: countries.code,
      postalCodeRequired: countries.postalCodeRequired,
    })
    .from(countries)
    .where(onlyShipping ? eq(countries.isShippingEnabled, true) : undefined)
    .orderBy(asc(countries.code));
}

export type SavedAddress = AddressSnapshot & { id: string; isDefault: boolean };

export async function listAddresses(
  db: Database,
  userId: string,
): Promise<SavedAddress[]> {
  const rows = await db
    .select()
    .from(addresses)
    .where(eq(addresses.userId, userId))
    .orderBy(desc(addresses.isDefaultShipping), asc(addresses.createdAt));
  return rows.map((row) => ({
    id: row.id,
    isDefault: row.isDefaultShipping,
    fullName: row.fullName,
    company: row.company ?? undefined,
    line1: row.line1,
    line2: row.line2 ?? undefined,
    city: row.city,
    region: row.region ?? undefined,
    postalCode: row.postalCode ?? undefined,
    countryCode: row.countryCode,
    phone: row.phone ?? undefined,
  }));
}

/** Saves a new or changed address. The first address becomes the default by itself. */
export async function saveAddress(
  db: Database,
  userId: string,
  address: AddressSnapshot,
  options: { id?: string; makeDefault: boolean },
): Promise<
  { kind: "saved"; id: string } | { kind: "limit" } | { kind: "missing" }
> {
  return db.transaction(async (tx) => {
    const [{ count }] = (await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(addresses)
      .where(eq(addresses.userId, userId))) as [{ count: number }];
    const values = {
      fullName: address.fullName,
      company: address.company ?? null,
      line1: address.line1,
      line2: address.line2 ?? null,
      city: address.city,
      region: address.region ?? null,
      postalCode: address.postalCode ?? null,
      countryCode: address.countryCode,
      phone: address.phone ?? null,
    };
    let id = options.id;
    if (id) {
      const updated = await tx
        .update(addresses)
        .set(values)
        .where(and(eq(addresses.id, id), eq(addresses.userId, userId)))
        .returning({ id: addresses.id });
      if (updated.length === 0) return { kind: "missing" as const };
    } else {
      if (count >= MAX_ADDRESSES) return { kind: "limit" as const };
      const [row] = await tx
        .insert(addresses)
        .values({ ...values, userId })
        .returning({ id: addresses.id });
      id = row!.id;
    }
    if (options.makeDefault || count === 0)
      await setDefault(tx as unknown as Database, userId, id);
    return { kind: "saved" as const, id };
  });
}

export async function setDefault(
  db: Database,
  userId: string,
  id: string,
): Promise<void> {
  const [owned] = await db
    .select({ id: addresses.id })
    .from(addresses)
    .where(and(eq(addresses.id, id), eq(addresses.userId, userId)));
  if (!owned) return;
  await db
    .update(addresses)
    .set({ isDefaultShipping: false, isDefaultBilling: false })
    .where(
      and(eq(addresses.userId, userId), eq(addresses.isDefaultShipping, true)),
    );
  await db
    .update(addresses)
    .set({ isDefaultShipping: true, isDefaultBilling: true })
    .where(eq(addresses.id, id));
}

/** Deletes an address; if it was the default, the oldest remaining one takes its place. */
export async function deleteAddress(
  db: Database,
  userId: string,
  id: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [gone] = await tx
      .delete(addresses)
      .where(and(eq(addresses.id, id), eq(addresses.userId, userId)))
      .returning({ wasDefault: addresses.isDefaultShipping });
    if (!gone?.wasDefault) return;
    const [next] = await tx
      .select({ id: addresses.id })
      .from(addresses)
      .where(eq(addresses.userId, userId))
      .orderBy(asc(addresses.createdAt))
      .limit(1);
    if (next)
      await tx
        .update(addresses)
        .set({ isDefaultShipping: true, isDefaultBilling: true })
        .where(inArray(addresses.id, [next.id]));
  });
}
