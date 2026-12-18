"use server";

import { getDb } from "@/db";
import { guarded } from "@/lib/admin/guard";
import {
  adjustReasons,
  adjustStock,
  type AdjustReason,
} from "@/lib/admin/inventory";
import { text, wholeNumber } from "@/lib/admin/parse";
import { CatalogRefused } from "@/lib/admin/products";
import type { FormState } from "@/lib/forms";

export async function adjustStockAction(
  variantId: string,
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  return guarded("inventory.adjust", async (member) => {
    const mode = text(formData, "mode");
    const reason = text(formData, "reason") as AdjustReason;
    if (mode !== "add" && mode !== "remove" && mode !== "set")
      throw new CatalogRefused("Choose to add, take away or set the count.");
    if (!adjustReasons.includes(reason))
      throw new CatalogRefused("Choose why the stock changes.");
    const after = await adjustStock(
      await getDb(),
      {
        variantId,
        mode,
        quantity: wholeNumber(formData, "quantity", "the number of pieces")!,
        reason,
        note: text(formData, "note"),
      },
      member.id,
    );
    return `Saved: ${after} on hand.`;
  });
}
