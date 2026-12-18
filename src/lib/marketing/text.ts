import { fill, type Dictionary } from "@/i18n/dictionaries";
import type { CouponProblem } from "./discounts";

/** Why a code does not apply, in the shopper's language. */
export function couponProblemText(
  t: Dictionary["rewards"],
  problem: CouponProblem,
  minimum: string | null,
): string {
  switch (problem) {
    case "notYet":
      return t.codeNotYet;
    case "ended":
      return t.codeEnded;
    case "usedUp":
      return t.codeUsedUp;
    case "usedByYou":
      return t.codeUsedByYou;
    case "minimum":
      return minimum ? fill(t.codeMinimum, { amount: minimum }) : t.codeUnknown;
    case "market":
      return t.codeMarket;
    case "nothingEligible":
      return t.codeNothingEligible;
    default:
      return t.codeUnknown;
  }
}
