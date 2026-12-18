import "server-only";
import { cookies, headers } from "next/headers";
import { currencyForCountryHeader } from "@/lib/geo/markets";
import { getActiveCurrencies } from "@/lib/money/active";
import {
  baseCurrency,
  CURRENCY_COOKIE,
  isCurrencyCode,
  type CurrencyCode,
} from "@/lib/money/currencies";

/**
 * The currency prices are shown in: the visitor's choice, else a guess from the country the CDN
 * reports, else the store's base currency; only currencies switched on in the panel. Checkout
 * confirms the currency that will be charged.
 */
export async function getDisplayCurrency(): Promise<CurrencyCode> {
  const active = await getActiveCurrencies();
  const chosen = (await cookies()).get(CURRENCY_COOKIE)?.value;
  if (isCurrencyCode(chosen) && active.includes(chosen)) return chosen;
  const guess = currencyForCountryHeader((await headers()).get("cf-ipcountry"));
  return guess && active.includes(guess) ? guess : baseCurrency;
}

/** The nonce the proxy put on this request, for any <script> the page adds itself. */
export async function getNonce(): Promise<string | undefined> {
  return (await headers()).get("x-nonce") ?? undefined;
}
