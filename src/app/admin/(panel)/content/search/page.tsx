import type { Metadata } from "next";
import { and, eq, isNull, or, sql } from "drizzle-orm";
import { SearchSettingsForm } from "@/components/admin/SearchForms";
import { Facts, NoAccess, PageHeader, Panel } from "@/components/admin/ui";
import { getDb } from "@/db";
import * as s from "@/db/schema";
import { isPublished } from "@/lib/catalog/shared";
import { env } from "@/lib/env";
import { readSearchSettings } from "@/lib/search/settings";
import { sitemapEntries } from "@/lib/search/sitemap";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Search and sharing" };

export default async function SearchSettingsPage() {
  const member = await requireStaff();
  if (!can(member, "content.edit"))
    return <NoAccess what="search and sharing settings" />;
  const db = await getDb();
  const { APP_ENV, APP_URL } = env();
  const [settings, entries, [missing]] = await Promise.all([
    readSearchSettings(db),
    sitemapEntries(db, APP_URL),
    db
      .select({ n: sql<number>`count(distinct ${s.products.id})::int` })
      .from(s.products)
      .innerJoin(
        s.productTranslations,
        eq(s.productTranslations.productId, s.products.id),
      )
      .where(
        and(
          isPublished(),
          or(
            isNull(s.productTranslations.seoDescription),
            eq(s.productTranslations.seoDescription, ""),
          ),
        ),
      ),
  ]);
  const live = APP_ENV === "production";
  return (
    <>
      <PageHeader
        title="Search and sharing"
        description="How the shop appears in Google and other search engines, and when a link to it is shared."
      />
      <Panel title="What search engines see">
        <Facts
          items={[
            [
              "Search engines",
              live
                ? "Invited: this is the live shop"
                : `Kept away: this copy runs as "${APP_ENV}", so it never competes with the live shop`,
            ],
            ["Site map", `${APP_URL}/sitemap.xml`],
            ["Pages in the site map", String(entries.length)],
            [
              "Pieces with no search description of their own",
              `${missing?.n ?? 0} (their product description is used instead)`,
            ],
          ]}
        />
        <p className="mt-4 text-sm text-taupe">
          Every piece and category page carries its own title, description,
          picture for sharing, and links to its other-language versions. Piece
          pages also tell search engines the price, stock and, once there are
          published reviews, the rating. Search titles and descriptions for a
          piece are set on its page under Products.
        </p>
      </Panel>
      <Panel title="Proving the site is yours">
        <SearchSettingsForm
          initial={{
            google: settings.googleVerification ?? "",
            bing: settings.bingVerification ?? "",
            profiles: settings.profiles.join("\n"),
          }}
        />
      </Panel>
    </>
  );
}
