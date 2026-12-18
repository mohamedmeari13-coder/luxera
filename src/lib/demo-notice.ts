import "server-only";
import { eq } from "drizzle-orm";
import { cache } from "react";
import { getDb } from "@/db";
import { productTags, tags } from "@/db/schema";
import { env } from "@/lib/env";

/**
 * Whether to say, at the top of every page, that the catalogue is the demo one. Only on a developer or
 * test machine (the demo catalogue cannot be loaded anywhere else) and only while demo products exist.
 */
export const showDemoNotice = cache(async (): Promise<boolean> => {
  const appEnv = env().APP_ENV;
  if (appEnv !== "local" && appEnv !== "test") return false;
  const db = await getDb();
  const rows = await db
    .select({ id: productTags.productId })
    .from(productTags)
    .innerJoin(tags, eq(tags.id, productTags.tagId))
    .where(eq(tags.code, "demo"))
    .limit(1);
  return rows.length > 0;
});
