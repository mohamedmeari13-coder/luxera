import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  deleteArticleAction,
  saveArticleAction,
} from "@/app/admin/actions/content";
import { ArticleForm } from "@/components/admin/ContentForms";
import { AdminForm } from "@/components/admin/forms";
import {
  NoAccess,
  PageHeader,
  Panel,
  Pill,
  table,
} from "@/components/admin/ui";
import { Notice } from "@/components/ui/Notice";
import { getDb } from "@/db";
import * as s from "@/db/schema";
import { eq } from "drizzle-orm";
import { localizePath } from "@/i18n/negotiate";
import { articleForEdit } from "@/lib/content/articles";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Article" };

const sectionPath = { journal: "/journal", guide: "/guides" } as const;

export default async function ArticlePage({
  params,
  searchParams,
}: PageProps<"/admin/content/articles/[id]">) {
  const member = await requireStaff();
  if (!can(member, "content.edit")) return <NoAccess what="articles" />;
  const { id } = await params;
  const { saved } = await searchParams;
  const db = await getDb();
  const found = await articleForEdit(db, id);
  if (!found) notFound();
  const { article, texts } = found;
  const [cover] = article.coverMediaId
    ? await db
        .select({
          id: s.mediaFiles.id,
          width: s.mediaFiles.width,
          height: s.mediaFiles.height,
        })
        .from(s.mediaFiles)
        .where(eq(s.mediaFiles.id, article.coverMediaId))
    : [];
  const firstLanguage = (["en", "ar", "he"] as const).find(
    (code) => texts[code].title,
  );
  return (
    <>
      <PageHeader
        title={texts.en.title || texts.ar.title || texts.he.title || "Article"}
        back={{ href: "/admin/content/articles", label: "Journal and guides" }}
        actions={
          article.publishedAt && firstLanguage ? (
            <span className="flex items-center gap-3">
              <Pill tone="emerald">Published</Pill>
              <Link
                href={localizePath(
                  firstLanguage,
                  `${sectionPath[article.kind]}/${article.slug}`,
                )}
                className={table.link}
                target="_blank"
              >
                Open in the shop
              </Link>
            </span>
          ) : (
            <Pill>Draft</Pill>
          )
        }
      />
      {saved === "1" && <Notice tone="emerald">Article created.</Notice>}
      <ArticleForm
        action={saveArticleAction.bind(null, article.id)}
        submit="Save article"
        initial={{
          kind: article.kind,
          slug: article.slug,
          cover: cover ?? null,
          published: article.publishedAt !== null,
          texts,
        }}
      />
      <Panel title="Delete">
        <AdminForm
          action={deleteArticleAction.bind(null, article.id)}
          submit="Delete article"
          variant="outline"
          confirm="The article is removed from the shop and the panel. This cannot be undone."
        />
      </Panel>
    </>
  );
}
