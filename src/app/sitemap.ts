import type { MetadataRoute } from "next";
import { getDb } from "@/db";
import { env } from "@/lib/env";
import { sitemapEntries } from "@/lib/search/sitemap";

/** /sitemap.xml: read fresh from the database, so a piece appears as soon as it is published. */
export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return sitemapEntries(await getDb(), env().APP_URL);
}
