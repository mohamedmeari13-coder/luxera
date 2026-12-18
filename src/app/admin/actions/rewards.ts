"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { guarded } from "@/lib/admin/guard";
import { AdminRefused } from "@/lib/admin/guard-errors";
import { flag, israelTime, list, moneyMinor, text } from "@/lib/admin/parse";
import {
  adjustPoints,
  endFlashSale,
  percentToBps,
  RewardsRefused,
  saveCoupon,
  saveLoyalty,
  setCouponActive,
  startFlashSale,
  type CouponDraft,
  type CouponKind,
} from "@/lib/admin/rewards";
import { auditStaff } from "@/lib/audit";
import type { FormState } from "@/lib/forms";
import { BAG_REMINDER_KEY } from "@/lib/marketing/bag-reminders";
import { baseCurrency, isCurrencyCode } from "@/lib/money/currencies";
import { writeSetting } from "@/lib/tax/settings";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Rest = [FormState, FormData];

/** Everything typed, to put back in the form after a refusal. */
function typed(formData: FormData): Record<string, string> {
  return Object.fromEntries(
    [...formData.entries()]
      .filter(
        (entry): entry is [string, string] =>
          typeof entry[1] === "string" && !entry[0].startsWith("$"),
      )
      .map(([key, value]) => [key, value]),
  );
}

/** A refusal about one field is shown beside that field; any other as the form's message. */
function refusal(error: unknown, values: Record<string, string>): FormState {
  if (error instanceof RewardsRefused && error.field)
    return {
      status: "error",
      fields: { [error.field]: error.message },
      values,
    };
  if (error instanceof Error && /Refused$/.test(error.name))
    return { status: "error", message: error.message, values };
  throw error;
}

/** Reads a form field, and turns a parse refusal into one about that field. */
function field<T>(name: string, read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (error instanceof AdminRefused)
      throw new RewardsRefused(error.message, name);
    throw error;
  }
}

function readCoupon(formData: FormData): CouponDraft {
  const kind = text(formData, "kind") as CouponKind;
  const rawCurrency = text(formData, "currency") || baseCurrency;
  const currency = isCurrencyCode(rawCurrency) ? rawCurrency : baseCurrency;
  const percent = text(formData, "percent");
  const whole = (name: string, label: string) =>
    field(name, () => {
      const raw = text(formData, name).replace(/[\s,]/g, "");
      if (!raw) return null;
      if (!/^\d{1,9}$/.test(raw))
        throw new AdminRefused(`${label} must be a whole number.`);
      return Number(raw);
    });
  return {
    code: text(formData, "code"),
    description: text(formData, "description"),
    kind,
    percentBps: kind === "percent" ? percentToBps(percent) : null,
    amountMinor:
      kind === "fixed"
        ? field("amount", () =>
            moneyMinor(text(formData, "amount"), currency, "The amount"),
          )
        : null,
    currencyCode: currency,
    minSubtotalMinor: field("minimum", () =>
      moneyMinor(text(formData, "minimum"), currency, "The minimum"),
    ),
    maxRedemptions: whole("maxRedemptions", "The total number of uses"),
    maxPerCustomer: whole("maxPerCustomer", "Uses per customer") ?? 1,
    categoryIds: list(formData, "categoryIds").filter((id) => UUID.test(id)),
    productIds: list(formData, "productIds").filter((id) => UUID.test(id)),
    excludeSaleItems: flag(formData, "excludeSaleItems"),
    marketCodes: list(formData, "marketCodes").filter((code) =>
      /^[A-Z0-9_-]{2,16}$/i.test(code),
    ),
    startsAt: field("startsAt", () =>
      israelTime(text(formData, "startsAt"), "Start"),
    ),
    endsAt: field("endsAt", () => israelTime(text(formData, "endsAt"), "End")),
    isActive: flag(formData, "isActive"),
  };
}

export async function saveCouponAction(
  id: string | null,
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  if (id && !UUID.test(id)) return { status: "error", message: "Not found." };
  const values = typed(formData);
  let saved = id;
  const result = await guarded("marketing.manage", async (member) => {
    try {
      saved = await saveCoupon(
        await getDb(),
        id,
        readCoupon(formData),
        member.id,
      );
    } catch (error) {
      return refusal(error, values);
    }
  });
  if (result.status === "error") return result;
  if (!id) redirect(`/admin/marketing/coupons/${saved}`);
  return { status: "done", message: "Saved." };
}

export async function switchCouponAction(
  id: string,
  isActive: boolean,
  ..._: Rest
) {
  if (!UUID.test(id))
    return { status: "error" as const, message: "Not found." };
  return guarded("marketing.manage", async (member) => {
    const code = await setCouponActive(await getDb(), id, isActive, member.id);
    return isActive
      ? `${code} is switched on.`
      : `${code} is switched off. Orders that already used it keep their discount.`;
  });
}

// ---------------------------------------------------------------- flash sales

export async function startFlashSaleAction(
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = typed(formData);
  return guarded("marketing.manage", async (member) => {
    try {
      const outcome = await startFlashSale(
        await getDb(),
        {
          title: text(formData, "title"),
          percentBps: percentToBps(text(formData, "percent")),
          categoryIds: list(formData, "categoryIds").filter((id) =>
            UUID.test(id),
          ),
          productIds: list(formData, "productIds").filter((id) =>
            UUID.test(id),
          ),
          startsAt: field("startsAt", () =>
            israelTime(text(formData, "startsAt"), "Start"),
          ),
          endsAt: field("endsAt", () =>
            israelTime(text(formData, "endsAt"), "End"),
          ),
        },
        member.id,
      );
      return `Sale prices set on ${outcome.prices} ${outcome.prices === 1 ? "price" : "prices"}.${outcome.skipped ? ` ${outcome.skipped} already had a sale of their own and were left as they are.` : ""}`;
    } catch (error) {
      return refusal(error, values);
    }
  });
}

export async function endFlashSaleAction(id: string, ..._: Rest) {
  if (!UUID.test(id))
    return { status: "error" as const, message: "Not found." };
  return guarded("marketing.manage", async (member) => {
    const cleared = await endFlashSale(await getDb(), id, member.id);
    return `Sale ended. ${cleared} sale ${cleared === 1 ? "price was" : "prices were"} taken off.`;
  });
}

// ---------------------------------------------------------------- points and referrals

export async function saveLoyaltyAction(
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = typed(formData);
  return guarded("marketing.manage", async (member) => {
    try {
      const number = (name: string, label: string, max: number) =>
        field(name, () => {
          const raw = text(formData, name).replace(/[\s,]/g, "");
          if (!/^\d{1,9}$/.test(raw) || Number(raw) > max)
            throw new AdminRefused(
              `${label}: a whole number from 0 to ${max.toLocaleString("en")}.`,
            );
          return Number(raw);
        });
      const value = field("value", () =>
        moneyMinor(text(formData, "value"), baseCurrency, "The value"),
      );
      if (value === null || value > 100_000)
        throw new RewardsRefused(
          "Fill in what 100 points are worth, up to ₪1,000.",
          "value",
        );
      const maxShare = number("maxSharePercent", "The largest share", 100);
      if (maxShare < 1)
        throw new RewardsRefused(
          "Allow points to pay for at least 1% of the pieces.",
          "maxSharePercent",
        );
      await saveLoyalty(
        await getDb(),
        {
          enabled: flag(formData, "enabled"),
          pointsPerUnit: number("pointsPerUnit", "Points per ₪1", 100),
          valuePer100Minor: value,
          minRedeem: number("minRedeem", "The fewest points", 1_000_000),
          maxSharePercent: maxShare,
          referralsEnabled: flag(formData, "referralsEnabled"),
          referrerPoints: number(
            "referrerPoints",
            "Points for the friend who invites",
            1_000_000,
          ),
          refereePoints: number(
            "refereePoints",
            "Points for the new customer",
            1_000_000,
          ),
        },
        member.id,
      );
      return "Saved. Checkout uses the new rules from now on.";
    } catch (error) {
      return refusal(error, values);
    }
  });
}

export async function adjustPointsAction(
  userId: string,
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  if (!UUID.test(userId)) return { status: "error", message: "Not found." };
  const values = typed(formData);
  return guarded("marketing.manage", async (member) => {
    try {
      const raw = text(formData, "points").replace(/[\s,]/g, "");
      if (!/^[-+]?\d{1,9}$/.test(raw))
        throw new RewardsRefused(
          "Give a whole number of points: 50 to add, -50 to take away.",
          "points",
        );
      const applied = await adjustPoints(
        await getDb(),
        { userId, points: Number(raw), note: text(formData, "note") },
        member.id,
      );
      if (applied === 0)
        return {
          status: "error",
          message: "Nothing changed: the customer has no points to take.",
        };
      return applied > 0
        ? `Added ${applied} points.`
        : `Took ${-applied} points.${Number(raw) < applied ? " That was all the customer had." : ""}`;
    } catch (error) {
      return refusal(error, values);
    }
  });
}

// ---------------------------------------------------------------- bag reminders

export async function saveBagRemindersAction(
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = typed(formData);
  return guarded("marketing.manage", async (member) => {
    const raw = text(formData, "delayHours");
    const delayHours = /^\d{1,2}$/.test(raw) ? Number(raw) : NaN;
    if (!(delayHours >= 1 && delayHours <= 72))
      return {
        status: "error",
        fields: { delayHours: "A whole number of hours, from 1 to 72." },
        values,
      };
    const db = await getDb();
    const value = { enabled: flag(formData, "enabled"), delayHours };
    await writeSetting(db, BAG_REMINDER_KEY, value, member.id);
    await auditStaff(db, {
      action: "bag_reminders.settings_changed",
      actorUserId: member.id,
      entityType: "setting",
      entityId: BAG_REMINDER_KEY,
      after: value,
    });
    return value.enabled
      ? `Saved. Shoppers who ask are reminded ${delayHours} ${delayHours === 1 ? "hour" : "hours"} after they last changed their bag.`
      : "Saved. Reminders are off, and the box at checkout is hidden.";
  });
}
