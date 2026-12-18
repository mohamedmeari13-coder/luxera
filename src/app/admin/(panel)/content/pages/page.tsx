import type { Metadata } from "next";
import Link from "next/link";
import {
  NoAccess,
  PageHeader,
  Panel,
  Pill,
  dateOnly,
  table,
} from "@/components/admin/ui";
import { getDb } from "@/db";
import { locales } from "@/i18n/config";
import { allPages } from "@/lib/content/pages";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";
import { pageNames } from "./names";

export const metadata: Metadata = { title: "Store pages" };

const languageNames = { en: "English", ar: "Arabic", he: "Hebrew" } as const;

export default async function StorePagesPage() {
  const member = await requireStaff();
  if (!can(member, "content.edit")) return <NoAccess what="store pages" />;
  const pages = await allPages(await getDb());
  return (
    <>
      <PageHeader
        title="Store pages"
        description="The store's policies, in your own words. A page appears in the shop's footer once it is published in English, Arabic and Hebrew. The store does not write legal text: have these checked by a lawyer for the countries you sell to."
      />
      <Panel>
        <div className={table.wrap}>
          <table className={table.table}>
            <thead className={table.head}>
              <tr>
                <th className={table.th}>Page</th>
                <th className={table.th}>Languages</th>
                <th className={table.th}>In the shop</th>
              </tr>
            </thead>
            <tbody>
              {pages.map((page) => {
                const missing = locales.filter((locale) => !page.texts[locale]);
                const updated = locales
                  .map((locale) => page.texts[locale]?.updatedAt)
                  .filter((date): date is Date => Boolean(date))
                  .sort((a, b) => b.getTime() - a.getTime())[0];
                return (
                  <tr key={page.kind} className={table.row}>
                    <td className={table.td}>
                      <Link
                        href={`/admin/content/pages/${page.kind}`}
                        className={table.link}
                      >
                        {pageNames[page.kind]}
                      </Link>
                      {updated && (
                        <span className="block text-sm text-taupe">
                          Changed {dateOnly.format(updated)}
                        </span>
                      )}
                    </td>
                    <td className={table.td}>
                      {missing.length === 3
                        ? "Not written"
                        : missing.length === 0
                          ? "All three"
                          : `Missing ${missing.map((locale) => languageNames[locale]).join(" and ")}`}
                    </td>
                    <td className={table.td}>
                      {page.published ? (
                        <Pill tone="emerald">Published</Pill>
                      ) : (
                        <Pill>Not shown</Pill>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}
