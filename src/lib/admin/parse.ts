import { isCurrencyCode, minorUnits } from "@/lib/money/currencies";
import { AdminRefused } from "./guard-errors";

/*
 * Reading admin form fields. Empty optional fields become null; anything that is not what the field
 * asks for is refused with a message that names the field.
 */

export function text(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value.trim() : "";
}

export function optional(formData: FormData, name: string): string | null {
  return text(formData, name) || null;
}

export function flag(formData: FormData, name: string): boolean {
  return formData.get(name) === "on" || formData.get(name) === "true";
}

export function list(formData: FormData, name: string): string[] {
  return formData
    .getAll(name)
    .filter(
      (value): value is string => typeof value === "string" && value !== "",
    );
}

export function wholeNumber(
  formData: FormData,
  name: string,
  label: string,
  { optional: canBeEmpty = false, min = 0 } = {},
): number | null {
  const raw = text(formData, name).replace(/[\s,]/g, "");
  if (!raw) {
    if (canBeEmpty) return null;
    throw new AdminRefused(`Fill in ${label}.`);
  }
  if (!/^-?\d{1,9}$/.test(raw) || Number(raw) < min)
    throw new AdminRefused(
      `${label.charAt(0).toUpperCase()}${label.slice(1)} must be a whole number${min === 0 ? ", 0 or more" : min === 1 ? " above 0" : ""}.`,
    );
  return Number(raw);
}

/** "1,250.50" in a currency → 125050 minor units. */
export function moneyMinor(
  raw: string,
  currency: string,
  label: string,
): number | null {
  const clean = raw.replace(/[\s,]/g, "");
  if (!clean) return null;
  if (!isCurrencyCode(currency))
    throw new AdminRefused(`Unknown currency ${currency}.`);
  const digits = minorUnits[currency];
  const pattern = new RegExp(`^\\d{1,9}(\\.\\d{1,${digits}})?$`);
  if (!pattern.test(clean))
    throw new AdminRefused(
      `${label} is an amount such as 490 or 490.50, without the currency sign.`,
    );
  const [whole, fraction = ""] = clean.split(".");
  return (
    Number(whole) * 10 ** digits + Number(fraction.padEnd(digits, "0") || 0)
  );
}

/** Minor units back to what the field shows: 125050 → "1250.50", 49000 → "490". */
export function moneyInput(
  minor: number | null | undefined,
  currency: string,
): string {
  if (minor === null || minor === undefined) return "";
  const digits = isCurrencyCode(currency) ? minorUnits[currency] : 2;
  const factor = 10 ** digits;
  return minor % factor === 0
    ? String(minor / factor)
    : (minor / factor).toFixed(digits);
}

const ZONE = "Asia/Jerusalem";

function zoneOffsetMinutes(at: Date): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: ZONE,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(at)
      .map((part) => [part.type, part.value]),
  );
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return Math.round((asUtc - at.getTime()) / 60_000);
}

/** A date and time typed in Israel time ("2026-12-20T10:00") as the moment it means. */
export function israelTime(raw: string, label: string): Date | null {
  if (!raw) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(raw);
  if (!match) throw new AdminRefused(`${label}: choose a date and time.`);
  const [, y, mo, d, h, mi] = match.map(Number) as number[];
  const guess = Date.UTC(y!, mo! - 1, d!, h!, mi!);
  let at = new Date(guess - zoneOffsetMinutes(new Date(guess)) * 60_000);
  at = new Date(guess - zoneOffsetMinutes(at) * 60_000);
  return at;
}

/** The other way, for a datetime-local field's value. */
export function israelInput(at: Date | null | undefined): string {
  if (!at) return "";
  const local = new Date(at.getTime() + zoneOffsetMinutes(at) * 60_000);
  return local.toISOString().slice(0, 16);
}
