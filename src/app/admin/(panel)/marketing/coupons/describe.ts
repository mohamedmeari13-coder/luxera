import type * as s from "@/db/schema";
import { money } from "@/lib/admin/format";
import type { PillTone } from "@/components/admin/ui";
import type { couponState } from "@/lib/admin/rewards";

type Coupon = typeof s.coupons.$inferSelect;

/** "15% off", "₪50 off", "Free delivery", with the conditions after it. */
export function couponGives(coupon: Coupon): string {
  const gives =
    coupon.kind === "percent"
      ? `${(coupon.percentBps ?? 0) / 100}% off`
      : coupon.kind === "fixed"
        ? `${money(coupon.amountMinor ?? 0, coupon.currencyCode ?? "ILS")} off`
        : "Free delivery";
  const scope = coupon.appliesTo ?? {};
  const only =
    (scope.categoryIds?.length ?? 0) + (scope.productIds?.length ?? 0) > 0
      ? " on chosen pieces"
      : "";
  const minimum = coupon.minSubtotalMinor
    ? `, from ${money(coupon.minSubtotalMinor, coupon.currencyCode ?? "ILS")}`
    : "";
  return `${gives}${only}${minimum}`;
}

export const couponStates: Record<
  ReturnType<typeof couponState>,
  [string, PillTone]
> = {
  on: ["On", "emerald"],
  scheduled: ["Starts later", "sapphire"],
  ended: ["Ended", "neutral"],
  usedUp: ["All used", "topaz"],
  off: ["Off", "neutral"],
};
