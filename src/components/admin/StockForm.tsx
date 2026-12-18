import { adjustStockAction } from "@/app/admin/actions/inventory";
import { AdminForm, Input, Select } from "@/components/admin/forms";
import { adjustReasons, reasonLabels } from "@/lib/admin/inventory";

/** Add, take away or set a variant's pieces on hand, with the reason kept in its history. */
export function StockForm({
  variantId,
  label,
}: {
  variantId: string;
  label: string;
}) {
  return (
    <AdminForm
      action={adjustStockAction.bind(null, variantId)}
      submit="Save"
      inline
      resetOnDone
    >
      <Select
        label="Change"
        name="mode"
        options={[
          { value: "add", label: "Add" },
          { value: "remove", label: "Take away" },
          { value: "set", label: "Set the count to" },
        ]}
        className="w-36"
        aria-description={label}
      />
      <Input
        label="Pieces"
        name="quantity"
        inputMode="numeric"
        className="w-20"
        required
      />
      <Select
        label="Why"
        name="reason"
        options={adjustReasons.map((reason) => ({
          value: reason,
          label: reasonLabels[reason]!,
        }))}
        className="w-48"
      />
      <Input
        label="Note"
        name="note"
        maxLength={300}
        className="min-w-40 flex-1"
      />
    </AdminForm>
  );
}
