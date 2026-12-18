import {
  ArticleList,
  articleListMetadata,
} from "@/components/content/Articles";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/guides">) {
  return articleListMetadata("guide", (await params).locale);
}

export default async function Page({ params }: PageProps<"/[locale]/guides">) {
  return <ArticleList kind="guide" locale={(await params).locale} />;
}
