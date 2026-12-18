"use client";

import { CheckboxField, SelectField, TextField } from "@/components/ui/Field";
import type { Dictionary } from "@/i18n/dictionaries";
import type { FormState } from "@/lib/forms";
import { useSelectValue } from "./FormParts";

export type AddressText = {
  account: Dictionary["account"];
  address: Dictionary["address"];
  forms: Dictionary["forms"];
};
export type CountryOption = { code: string; name: string };

/** The fields of a delivery address, shared by the address book and checkout. */
export function AddressFields({
  t,
  countries,
  state,
  initial,
  countryHint,
}: {
  t: AddressText;
  countries: CountryOption[];
  state: FormState;
  initial?: Record<string, string | undefined>;
  countryHint?: string;
}) {
  const value = (name: string) => state.values?.[name] ?? initial?.[name] ?? "";
  const error = (name: string) => state.fields?.[name];
  const country = useSelectValue(state.values?.countryCode, state);
  const optional = t.forms.optional;
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <TextField
        className="sm:col-span-2"
        label={t.address.fullName}
        name="fullName"
        autoComplete="name"
        maxLength={100}
        required
        defaultValue={value("fullName")}
        error={error("fullName")}
      />
      <SelectField
        ref={country}
        className="sm:col-span-2"
        label={t.forms.countryLabel}
        name="countryCode"
        autoComplete="country"
        required
        defaultValue={value("countryCode")}
        hint={countryHint}
        error={error("countryCode")}
      >
        {countries.length !== 1 && <option value="">—</option>}
        {countries.map((option) => (
          <option key={option.code} value={option.code}>
            {option.name}
          </option>
        ))}
      </SelectField>
      <TextField
        className="sm:col-span-2"
        label={t.address.line1}
        name="line1"
        autoComplete="address-line1"
        maxLength={120}
        required
        defaultValue={value("line1")}
        error={error("line1")}
      />
      <TextField
        className="sm:col-span-2"
        label={t.address.line2}
        optionalLabel={optional}
        name="line2"
        autoComplete="address-line2"
        maxLength={120}
        defaultValue={value("line2")}
        error={error("line2")}
      />
      <TextField
        label={t.address.city}
        name="city"
        autoComplete="address-level2"
        maxLength={80}
        required
        defaultValue={value("city")}
        error={error("city")}
      />
      <TextField
        label={t.address.postalCode}
        name="postalCode"
        autoComplete="postal-code"
        maxLength={16}
        defaultValue={value("postalCode")}
        error={error("postalCode")}
      />
      <TextField
        label={t.address.region}
        optionalLabel={optional}
        name="region"
        autoComplete="address-level1"
        maxLength={80}
        defaultValue={value("region")}
        error={error("region")}
      />
      <TextField
        label={t.address.company}
        optionalLabel={optional}
        name="company"
        autoComplete="organization"
        maxLength={100}
        defaultValue={value("company")}
        error={error("company")}
      />
      <TextField
        className="sm:col-span-2"
        label={t.account.phone}
        optionalLabel={optional}
        hint={t.account.phoneHint}
        type="tel"
        name="phone"
        autoComplete="tel"
        inputMode="tel"
        dir="ltr"
        maxLength={24}
        defaultValue={value("phone")}
        error={error("phone")}
      />
    </div>
  );
}

export { CheckboxField };
