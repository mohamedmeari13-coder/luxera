import type { Locale } from "../config";
import { ar } from "./ar";
import { en, type Dictionary } from "./en";
import { he } from "./he";

const dictionaries: Record<Locale, Dictionary> = { en, ar, he };

export function getDictionary(locale: Locale): Dictionary {
  return dictionaries[locale];
}

export { fill } from "../fill";

export type { Dictionary };
