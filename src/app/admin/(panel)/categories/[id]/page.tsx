import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { deleteCategoryAction } from "@/app/admin/actions/categories";
import { CategoryForm } from "@/components/admin/CategoryForm";
import { AdminForm } from "@/components/admin/forms";
import { NoAccess, PageHeader, Panel, table } from "@/components/admin/ui";
import { Notice } from "@/components/ui/Notice";
import { getDb } from "@/db";
import { listCategories, treeOrder } from "@/lib/admin/categories";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Edit category" };

export default async function CategoryPage({
  params,
  searchParams,
}: PageProps<"/admin/categories/[id]">) {
  const member = await requireStaff();
  if (!can(member, "products.view")) return <NoAccess what="the catalogue" />;
  const { id } = await params;
  const query = await searchParams;
  const all = treeOrder(await listCategories(await getDb()));
  const category = all.find((row) => row.id === id);
  if (!category) notFound();
  const edit = can(member, "products.edit");
  return (
    <>
      <PageHeader
        title={category.texts.en?.name ?? category.code}
        back={{ href: "/admin/categories", label: "All categories" }}
        description={
          <>
            {category.products} {category.products === 1 ? "piece" : "pieces"}.{" "}
            <Link
              href={`/admin/products?category=${category.id}`}
              className={table.link}
            >
              See them
            </Link>
          </>
        }
      />
      {query.created && <Notice tone="emerald">Category created.</Notice>}
      <CategoryForm category={category} all={all} edit={edit} />
      {edit && category.products === 0 && category.children === 0 && (
        <Panel
          title="Delete this category"
          description="It has no pieces and no sub-categories."
        >
          <AdminForm
            action={deleteCategoryAction.bind(null, category.id)}
            submit="Delete category"
            variant="outline"
            confirm="Delete this category for good?"
          />
        </Panel>
      )}
    </>
  );
}
