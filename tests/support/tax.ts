import type { BagView } from "@/lib/bag/core";
import type { TaxOutcome } from "@/lib/tax/engine";

/** No tax rule is switched on: every line carries no tax (what checkout works out without rules). */
export function noTax(view: Pick<BagView, "lines">): TaxOutcome {
  return {
    pricesIncludeTax: true,
    lines: view.lines.map((line) => ({
      key: line.variantId,
      rateBps: 0,
      taxMinor: 0,
      ruleId: null,
    })),
    shipping: { rateBps: 0, taxMinor: 0, ruleId: null },
    taxMinor: 0,
    addedMinor: 0,
    breakdown: [],
    overLimit: null,
  };
}
