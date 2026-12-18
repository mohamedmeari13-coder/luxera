import "server-only";
import { eq } from "drizzle-orm";
import { cache } from "react";
import { z } from "zod";
import { getDb } from "@/db";
import { systemSettings } from "@/db/schema";

const brandSchema = z.object({ name: z.string().trim().min(1).max(40) });

export const DEFAULT_BRAND_NAME = "LUXÉRA";

/** The brand name set in the admin settings (key "brand"); LUXÉRA until it is changed. Once per request. */
export const getBrandName = cache(async (): Promise<string> => {
  const db = await getDb();
  const [row] = await db
    .select({ value: systemSettings.value })
    .from(systemSettings)
    .where(eq(systemSettings.key, "brand"));
  const parsed = brandSchema.safeParse(row?.value);
  return parsed.success ? parsed.data.name : DEFAULT_BRAND_NAME;
});
