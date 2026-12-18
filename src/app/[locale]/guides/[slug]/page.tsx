import { ArticleView, articleMetadata } from "@/components/content/Articles";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/guides/[slug]">) {
  const { locale, slug } = await params;
  return articleMetadata("guide", locale, slug);
}

export default async function Page({
  params,
}: PageProps<"/[locale]/guides/[slug]">) {
  const { locale, slug } = await params;
  return <ArticleView kind="guide" locale={locale} slug={slug} />;
}
