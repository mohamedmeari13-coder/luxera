import { saveTaxRuleAction } from "@/app/admin/actions/tax";
import {
  AdminForm,
  Check,
  Input,
  Select,
  TextArea,
} from "@/components/admin/forms";
import * as s from "@/db/schema";
import { classNames, schemeNames } from "@/lib/admin/tax";

type Rule = typeof s.taxRules.$inferSelect;

/** Adding or changing a tax rule. Server-rendered; the action checks everything again. */
export function TaxRuleForm({
  rule,
  places,
  used,
}: {
  rule: Rule | null;
  places: Array<{ value: string; label: string }>;
  /** Orders were taxed with it: its rate, place and start stay. */
  used: boolean;
}) {
  const where = rule
    ? rule.countryCode
      ? `country:${rule.countryCode}`
      : `market:${rule.marketCode}`
    : "country:IL";
  return (
    <AdminForm
      action={saveTaxRuleAction.bind(null, rule?.id ?? null)}
      submit={rule ? "Save rule" : "Add rule"}
      className="flex flex-col gap-4"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Select
          label="Where"
          name="where"
          defaultValue={where}
          options={places}
          disabled={used}
        />
        <Select
          label="Kind of goods"
          name="taxClass"
          defaultValue={rule?.taxClass ?? "standard"}
          options={s.taxClasses.map((value) => ({
            value,
            label: classNames[value],
          }))}
          hint="Each piece has a kind; almost all jewellery is standard."
          disabled={used}
        />
        <Input
          label="Rate (%)"
          name="rate"
          inputMode="decimal"
          defaultValue={rule ? String(rule.rateBps / 100) : ""}
          placeholder="18"
          dir="ltr"
          disabled={used}
        />
        <Select
          label="Scheme"
          name="scheme"
          defaultValue={rule?.scheme ?? "domestic"}
          options={s.taxSchemes.map((value) => ({
            value,
            label: schemeNames[value],
          }))}
          hint="IOSS and UK rules apply only up to their limits (EUR 150, GBP 135) and need the numbers on the Tax page."
          disabled={used}
        />
        <Input
          label="Starts on"
          name="validFrom"
          type="date"
          defaultValue={rule?.validFrom ?? ""}
          disabled={used}
        />
        <Input
          label="Ends on (optional)"
          name="validTo"
          type="date"
          defaultValue={rule?.validTo ?? ""}
          hint="Not charged from this day on."
        />
        <Input
          label="Name in English"
          name="name_en"
          defaultValue={rule?.name.en ?? "VAT"}
          maxLength={40}
          hint="Shown to customers next to the amount, such as VAT."
        />
        <Input
          label="Name in Arabic"
          name="name_ar"
          defaultValue={rule?.name.ar ?? ""}
          maxLength={40}
          dir="rtl"
          lang="ar"
          placeholder="ضريبة القيمة المضافة"
        />
        <Input
          label="Name in Hebrew"
          name="name_he"
          defaultValue={rule?.name.he ?? ""}
          maxLength={40}
          dir="rtl"
          lang="he"
          placeholder='מע"מ'
        />
        <Check
          name="appliesToShipping"
          label="Delivery is taxed too"
          hint="At the rate of the order's main piece."
          defaultChecked={rule?.appliesToShipping ?? true}
          className="self-end"
          disabled={used}
        />
        <TextArea
          label="Notes (optional)"
          name="notes"
          defaultValue={rule?.notes ?? ""}
          maxLength={1000}
          hint="Where the rate comes from, who confirmed it."
          className="sm:col-span-2"
        />
      </div>
      {used && (
        <>
          {/* The fields kept as they are still travel with the form. */}
          <input type="hidden" name="where" value={where} />
          <input type="hidden" name="taxClass" value={rule!.taxClass} />
          <input
            type="hidden"
            name="rate"
            value={String(rule!.rateBps / 100)}
          />
          <input type="hidden" name="scheme" value={rule!.scheme} />
          <input type="hidden" name="validFrom" value={rule!.validFrom} />
          {rule!.appliesToShipping && (
            <input type="hidden" name="appliesToShipping" value="on" />
          )}
        </>
      )}
    </AdminForm>
  );
}
