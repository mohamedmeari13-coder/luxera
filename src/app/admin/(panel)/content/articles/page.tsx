import type { Metadata } from "next";
import Link from "next/link";
import {
  Empty,
  NoAccess,
  PageHeader,
  Pill,
  dateTime,
  table,
} from "@/components/admin/ui";
import { buttonClasses } from "@/components/ui/Button";
import { getDb } from "@/db";
import { adminArticles } from "@/lib/content/articles";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Journal and guides" };

const sections = { journal: "Journal", guide: "Guide" } as const;
const languageNames = { en: "English", ar: "Arabic", he: "Hebrew" } as const;

export default async function ArticlesPage() {
  const member = await requireStaff();
  if (!can(member, "content.edit"))
    return <NoAccess what="the journal and guides" />;
  const articles = await adminArticles(await getDb());
  return (
    <>
      <PageHeader
        title="Journal and guides"
        description="Articles for the shop: the journal (stories, new pieces, events) and guides (ring sizes, materials, care, styling). Each shows in the languages it is written in, once published."
        actions={
          <Link
            href="/admin/content/articles/new"
            className={buttonClasses("solid", "sm")}
          >
            New article
          </Link>
        }
      />
      {articles.length === 0 ? (
        <Empty>
          No articles yet. A size guide and a care guide answer the questions
          customers ask most.
        </Empty>
      ) : (
        <div className={table.wrap}>
          <table className={table.table}>
            <thead className={table.head}>
              <tr>
                <th className={table.th}>Title</th>
                <th className={table.th}>Section</th>
                <th className={table.th}>Languages</th>
                <th className={table.th}>State</th>
                <th className={table.th}>Changed</th>
              </tr>
            </thead>
            <tbody>
              {articles.map((article) => (
                <tr key={article.id} className={table.row}>
                  <td className={table.td}>
                    <Link
                      href={`/admin/content/articles/${article.id}`}
                      className={table.link}
                    >
                      {article.title || article.slug}
                    </Link>
                  </td>
                  <td className={table.td}>{sections[article.kind]}</td>
                  <td className={table.td}>
                    {article.languages
                      .map((code) => languageNames[code])
                      .join(", ")}
                  </td>
                  <td className={table.td}>
                    {article.publishedAt ? (
                      <Pill tone="emerald">Published</Pill>
                    ) : (
                      <Pill>Draft</Pill>
                    )}
                  </td>
                  <td className={table.td}>
                    {dateTime.format(article.updatedAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
