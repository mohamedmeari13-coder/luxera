"use server";

import { getDb } from "@/db";
import {
  addManualRate,
  fetchRatesNow,
  saveCurrency,
  setRatesFeed,
} from "@/lib/admin/currencies";
import { guarded } from "@/lib/admin/guard";
import { flag, text } from "@/lib/admin/parse";
import type { FormState } from "@/lib/forms";
import { baseCurrency } from "@/lib/money/currencies";

type Rest = [FormState, FormData];

export async function currencyAction(
  code: string,
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  return guarded("settings.store", async (member) => {
    await saveCurrency(
      await getDb(),
      code,
      {
        isActive: flag(formData, "isActive"),
        rounding: text(formData, "rounding"),
      },
      member.id,
    );
    return "Saved.";
  });
}

export async function manualRateAction(
  code: string,
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  return guarded("settings.store", async (member) => {
    const perUnit = await addManualRate(
      await getDb(),
      code,
      text(formData, "perUnit"),
      flag(formData, "confirmed"),
      member.id,
    );
    return `Saved: 1 ${code} = ${perUnit} ${baseCurrency}, used from now.`;
  });
}

export async function fetchRatesAction(..._: Rest) {
  return guarded("settings.store", async (member) =>
    fetchRatesNow(await getDb(), member.id),
  );
}

export async function ratesFeedAction(auto: boolean, ..._: Rest) {
  return guarded("settings.store", async (member) => {
    await setRatesFeed(await getDb(), auto, member.id);
    return auto
      ? "The Bank of Israel's rates will be fetched by the background job, at most every three hours."
      : "Rates are no longer fetched automatically.";
  });
}
