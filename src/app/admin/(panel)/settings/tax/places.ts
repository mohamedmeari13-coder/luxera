import { asc } from "drizzle-orm";
import { countryName } from "@/components/admin/ui";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";

/** Where a rule can apply: each market, then each country by name. */
export async function rulePlaces(db: Database) {
  const [markets, countries] = await Promise.all([
    db
      .select({ code: s.markets.code, name: s.markets.name })
      .from(s.markets)
      .orderBy(asc(s.markets.sort)),
    db.select({ code: s.countries.code }).from(s.countries),
  ]);
  return [
    ...markets.map((market) => ({
      value: `market:${market.code}`,
      label: `Market: ${market.name.en ?? market.code} (where no country rule applies)`,
    })),
    ...countries
      .map((country) => ({
        value: `country:${country.code}`,
        label: countryName(country.code),
      }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  ];
}
