"use server";

import { cookies } from "next/headers";
import { getActiveCurrencies } from "@/lib/money/active";
import { CURRENCY_COOKIE, isCurrencyCode } from "@/lib/money/currencies";

const ONE_YEAR = 60 * 60 * 24 * 365;

/**
 * Remembers the currency chosen in the header. Anything but a currency switched on is ignored.
 * Server actions only accept requests from this site's own pages (Next checks Origin against Host).
 */
export async function setDisplayCurrency(formData: FormData): Promise<void> {
  const value = formData.get("currency");
  if (typeof value !== "string" || !isCurrencyCode(value)) return;
  if (!(await getActiveCurrencies()).includes(value)) return;
  (await cookies()).set(CURRENCY_COOKIE, value, {
    path: "/",
    maxAge: ONE_YEAR,
    sameSite: "lax",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
  });
}
