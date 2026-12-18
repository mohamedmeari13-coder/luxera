import type { MetadataRoute } from "next";
import { env } from "@/lib/env";
import { privatePaths } from "@/lib/search/sitemap";

export const dynamic = "force-dynamic";

/**
 * /robots.txt. Only the live store (APP_ENV=production) invites search engines; a local copy, a test
 * or a staging site asks them to stay away entirely, so it never competes with the real shop.
 */
export default function robots(): MetadataRoute.Robots {
  const { APP_ENV, APP_URL } = env();
  if (APP_ENV !== "production")
    return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: { userAgent: "*", allow: "/", disallow: privatePaths() },
    sitemap: `${APP_URL}/sitemap.xml`,
  };
}
