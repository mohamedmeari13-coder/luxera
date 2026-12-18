import {
  ArticleList,
  articleListMetadata,
} from "@/components/content/Articles";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/journal">) {
  return articleListMetadata("journal", (await params).locale);
}

export default async function Page({ params }: PageProps<"/[locale]/journal">) {
  return <ArticleList kind="journal" locale={(await params).locale} />;
}
