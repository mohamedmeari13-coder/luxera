import type { Metadata } from "next";
import { saveArticleAction } from "@/app/admin/actions/content";
import { ArticleForm } from "@/components/admin/ContentForms";
import { NoAccess, PageHeader } from "@/components/admin/ui";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "New article" };

const empty = {
  title: "",
  excerpt: "",
  body: "",
  seoTitle: "",
  seoDescription: "",
};

export default async function NewArticlePage({
  searchParams,
}: PageProps<"/admin/content/articles/new">) {
  const member = await requireStaff();
  if (!can(member, "content.edit")) return <NoAccess what="articles" />;
  const { section } = await searchParams;
  return (
    <>
      <PageHeader
        title="New article"
        back={{ href: "/admin/content/articles", label: "Journal and guides" }}
      />
      <ArticleForm
        action={saveArticleAction.bind(null, null)}
        submit="Save article"
        initial={{
          kind: section === "guide" ? "guide" : "journal",
          slug: "",
          cover: null,
          published: false,
          texts: { en: empty, ar: empty, he: empty },
        }}
      />
    </>
  );
}
