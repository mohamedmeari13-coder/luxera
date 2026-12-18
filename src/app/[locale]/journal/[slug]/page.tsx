import { ArticleView, articleMetadata } from "@/components/content/Articles";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/journal/[slug]">) {
  const { locale, slug } = await params;
  return articleMetadata("journal", locale, slug);
}

export default async function Page({
  params,
}: PageProps<"/[locale]/journal/[slug]">) {
  const { locale, slug } = await params;
  return <ArticleView kind="journal" locale={locale} slug={slug} />;
}
