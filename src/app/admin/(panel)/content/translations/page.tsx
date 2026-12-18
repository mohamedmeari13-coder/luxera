import type { Metadata } from "next";
import Link from "next/link";
import {
  NoAccess,
  PageHeader,
  Panel,
  Pill,
  table,
} from "@/components/admin/ui";
import { getDb } from "@/db";
import type { Locale } from "@/i18n/config";
import { translationGaps } from "@/lib/admin/translations";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";
import { pageNames } from "../pages/names";
import type { StorePageKind } from "@/lib/content/pages";

export const metadata: Metadata = { title: "Translations" };

const languageNames: Record<Locale, string> = {
  en: "English",
  ar: "Arabic",
  he: "Hebrew",
};

type Gap = { id: string; label: string; missing: Locale[]; fields: string[] };

function GapTable({
  gaps,
  href,
  what,
}: {
  gaps: Gap[];
  href: ((id: string) => string) | null;
  what: string;
}) {
  if (gaps.length === 0)
    return (
      <p className="text-[0.9375rem] text-taupe">
        Every {what} has its text in all three languages.
      </p>
    );
  return (
    <div className={table.wrap}>
      <table className={table.table}>
        <thead className={table.head}>
          <tr>
            <th className={table.th}>Name</th>
            <th className={table.th}>Missing in</th>
            <th className={table.th}>What</th>
          </tr>
        </thead>
        <tbody>
          {gaps.map((gap) => (
            <tr key={gap.id} className={table.row}>
              <td className={table.td}>
                {href ? (
                  <Link href={href(gap.id)} className={table.link}>
                    {gap.label}
                  </Link>
                ) : (
                  gap.label
                )}
              </td>
              <td className={table.td}>
                <span className="flex flex-wrap gap-1.5">
                  {gap.missing.map((locale) => (
                    <Pill key={locale} tone="topaz">
                      {languageNames[locale]}
                    </Pill>
                  ))}
                </span>
              </td>
              <td className={table.td}>{gap.fields.join(", ")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function TranslationsPage() {
  const member = await requireStaff();
  if (!can(member, "content.edit")) return <NoAccess what="translations" />;
  const gaps = await translationGaps(await getDb());
  const canProducts = can(member, "products.edit");
  return (
    <>
      <PageHeader
        title="Translations"
        description="What still lacks its Arabic or Hebrew text. Where a translation is missing, the shop shows the English text, so nothing breaks, but the page is in the wrong language. The shop's own wording (buttons, checkout, emails) is already in all three."
      />
      <Panel
        title="Pieces"
        description={`${gaps.productGaps.length} of ${gaps.counts.products} pieces need text. Archived pieces are left out.`}
      >
        <GapTable
          gaps={gaps.productGaps}
          href={canProducts ? (id) => `/admin/products/${id}` : null}
          what="piece"
        />
      </Panel>
      <div className="grid gap-6 2xl:grid-cols-2">
        <Panel title="Categories">
          <GapTable
            gaps={gaps.categoryGaps}
            href={canProducts ? (id) => `/admin/categories/${id}` : null}
            what="category"
          />
        </Panel>
        <Panel
          title="Collections"
          description="Collections have no editing page in the panel yet; this lists their gaps for when they do."
        >
          <GapTable gaps={gaps.collectionGaps} href={null} what="collection" />
        </Panel>
      </div>
      <Panel title="Store pages">
        <GapTable
          gaps={gaps.pageGaps.map((gap) => ({
            ...gap,
            label: pageNames[gap.id as StorePageKind],
          }))}
          href={(id) => `/admin/content/pages/${id}`}
          what="written page"
        />
      </Panel>
    </>
  );
}
