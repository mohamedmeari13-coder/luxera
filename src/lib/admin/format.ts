import { formatMoney } from "@/lib/money/format";
import { isCurrencyCode } from "@/lib/money/currencies";
import { providerNames } from "@/lib/payments/capabilities";

/** Money in the admin panel (English). An unknown currency code is shown as the bare number. */
export function money(minor: number | bigint, currency: string): string {
  const amount = Number(minor);
  return isCurrencyCode(currency)
    ? formatMoney(Math.round(amount), currency, "en")
    : `${(amount / 100).toFixed(2)} ${currency}`;
}

/** "paid_at" style codes as words: "ready_to_ship" → "Ready to ship". */
export function words(code: string): string {
  const text = code.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A payment provider's name as customers see it on the payment step. */
export function providerName(code: string): string {
  return (providerNames as Record<string, string>)[code] ?? words(code);
}
