import {
  deleteVariantAction,
  saveVariantAction,
} from "@/app/admin/actions/products";
import { AdminForm, Check, Input, Select } from "@/components/admin/forms";
import { Panel } from "@/components/admin/ui";
import { israelInput, moneyInput } from "@/lib/admin/parse";
import type { VariantEditor } from "@/lib/admin/products";
import { baseCurrency, currencyCodes } from "@/lib/money/currencies";

type Attribute = {
  id: string;
  name: { en: string };
  isVariantOption: boolean;
  values: Array<{ id: string; name: { en: string } }>;
};

/** Creating or editing one variant: its code, options, prices per currency and (for some roles) cost. */
export function VariantForm({
  productId,
  variant,
  attributes,
  edit,
  costs,
  canDelete,
}: {
  productId: string;
  variant: VariantEditor | null;
  attributes: Attribute[];
  edit: boolean;
  costs: boolean;
  canDelete: boolean;
}) {
  const options = attributes.filter((attribute) => attribute.isVariantOption);
  return (
    <>
      <AdminForm
        action={saveVariantAction.bind(null, productId, variant?.id ?? null)}
        submit={variant ? "Save variant" : "Create variant"}
        disabled={!edit}
        className="flex flex-col gap-6"
      >
        <Panel title="Variant">
          <div className="grid gap-4 md:grid-cols-3">
            <Input
              label="Variant code (SKU)"
              name="sku"
              defaultValue={variant?.sku ?? ""}
              maxLength={48}
              hint="For example LX-RG-014-GOLD-52."
            />
            <Input
              label="Barcode"
              name="barcode"
              defaultValue={variant?.barcode ?? ""}
              maxLength={32}
            />
            <Input
              label="Weight (grams)"
              name="weightGrams"
              inputMode="numeric"
              defaultValue={variant?.weightGrams?.toString() ?? ""}
              hint="When it differs from the product's weight."
            />
          </div>
          <div className="flex flex-col gap-2">
            <Check
              name="isActive"
              label="On sale in the shop"
              defaultChecked={variant?.isActive ?? true}
            />
            <Check
              name="isDefault"
              label="Shown first on the product page"
              defaultChecked={variant?.isDefault ?? false}
            />
          </div>
        </Panel>
        {options.length > 0 && (
          <Panel
            title="Options"
            description="What tells this variant apart from the others."
          >
            <div className="grid gap-4 md:grid-cols-3">
              {options.map((attribute) => (
                <Select
                  key={attribute.id}
                  label={attribute.name.en}
                  name="optionId"
                  defaultValue={
                    attribute.values.find((value) =>
                      variant?.optionValueIds.includes(value.id),
                    )?.id ?? ""
                  }
                  options={[
                    { value: "", label: "Not used" },
                    ...attribute.values.map((value) => ({
                      value: value.id,
                      label: value.name.en,
                    })),
                  ]}
                />
              ))}
            </div>
          </Panel>
        )}
        <Panel
          title="Prices"
          description={`${baseCurrency} is required to sell the variant. A currency left empty is converted from ${baseCurrency} at the latest exchange rate and rounded to a shelf price. A sale price applies between its dates (Israel time); without dates it applies until removed.`}
        >
          <div className="flex flex-col gap-5">
            {currencyCodes.map((currency) => {
              const price = variant?.prices.find(
                (row) => row.currencyCode === currency,
              );
              return (
                <fieldset
                  key={currency}
                  className="grid gap-3 border-t border-line pt-4 md:grid-cols-4"
                >
                  <legend className="sr-only">{currency}</legend>
                  <Input
                    label={`Price in ${currency}`}
                    name={`price_${currency}`}
                    inputMode="decimal"
                    defaultValue={moneyInput(price?.priceMinor, currency)}
                    hint={currency === baseCurrency ? "Required." : undefined}
                  />
                  <Input
                    label={`Sale price in ${currency}`}
                    name={`sale_${currency}`}
                    inputMode="decimal"
                    defaultValue={moneyInput(price?.salePriceMinor, currency)}
                  />
                  <Input
                    label="Sale starts"
                    name={`saleStarts_${currency}`}
                    type="datetime-local"
                    defaultValue={israelInput(price?.saleStartsAt)}
                  />
                  <Input
                    label="Sale ends"
                    name={`saleEnds_${currency}`}
                    type="datetime-local"
                    defaultValue={israelInput(price?.saleEndsAt)}
                  />
                </fieldset>
              );
            })}
          </div>
        </Panel>
        {costs && (
          <Panel
            title="Cost"
            description={`What one piece cost the store, in ${baseCurrency}. Only staff who may see costs see this.`}
          >
            <Input
              label={`Cost in ${baseCurrency}`}
              name="cost"
              inputMode="decimal"
              defaultValue={moneyInput(variant?.costMinor, baseCurrency)}
              className="max-w-xs"
            />
          </Panel>
        )}
      </AdminForm>
      {variant && canDelete && (
        <Panel
          title="Delete this variant"
          description="Only a variant that was never ordered can be deleted. Otherwise switch it off above."
        >
          <AdminForm
            action={deleteVariantAction.bind(null, productId, variant.id)}
            submit="Delete variant"
            variant="outline"
            confirm="Delete this variant, its prices and its stock records for good?"
          />
        </Panel>
      )}
    </>
  );
}
