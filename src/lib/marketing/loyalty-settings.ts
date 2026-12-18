import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";

/** The loyalty and referral programme, as the owner set it. Off until switched on. */
export const LOYALTY_KEY = "marketing.loyalty";

export const loyaltySchema = z.object({
  enabled: z.boolean(),
  /** Points earned for each whole unit of the base currency paid for pieces (after discounts). */
  pointsPerUnit: z.number().int().min(0).max(100),
  /** What 100 points take off, in base-currency minor units (500 = ₪5). */
  valuePer100Minor: z.number().int().min(0).max(100_000),
  /** The fewest points that can be spent at once. */
  minRedeem: z.number().int().min(0).max(1_000_000),
  /** The largest share of the pieces that points may pay for. */
  maxSharePercent: z.number().int().min(1).max(100),
  referralsEnabled: z.boolean(),
  /** Points for the customer who referred, when the new customer's first order is paid. */
  referrerPoints: z.number().int().min(0).max(1_000_000),
  /** Points for the new customer on that first paid order. */
  refereePoints: z.number().int().min(0).max(1_000_000),
  /** When each part was last switched on: only orders paid from then on are rewarded. */
  enabledAt: z.iso.datetime().nullable().optional(),
  referralsEnabledAt: z.iso.datetime().nullable().optional(),
});

export type LoyaltySettings = z.infer<typeof loyaltySchema>;

export const loyaltyOff: LoyaltySettings = {
  enabled: false,
  pointsPerUnit: 1,
  valuePer100Minor: 500,
  minRedeem: 100,
  maxSharePercent: 50,
  referralsEnabled: false,
  referrerPoints: 200,
  refereePoints: 100,
};

export async function loyaltySettings(db: Database): Promise<LoyaltySettings> {
  const [row] = await db
    .select({ value: s.systemSettings.value })
    .from(s.systemSettings)
    .where(eq(s.systemSettings.key, LOYALTY_KEY));
  const parsed = loyaltySchema.safeParse(row?.value);
  return parsed.success ? parsed.data : loyaltyOff;
}

/** What a number of points takes off, in base-currency minor units (rounded down). */
export function pointsValueBase(
  points: number,
  settings: Pick<LoyaltySettings, "valuePer100Minor">,
): number {
  return Math.floor((points * settings.valuePer100Minor) / 100);
}

/** Points earned for an amount paid, in base-currency minor units. */
export function pointsEarned(
  paidBaseMinor: number,
  settings: Pick<LoyaltySettings, "pointsPerUnit">,
  baseMinorUnits = 2,
): number {
  return Math.max(
    0,
    Math.floor((paidBaseMinor / 10 ** baseMinorUnits) * settings.pointsPerUnit),
  );
}
