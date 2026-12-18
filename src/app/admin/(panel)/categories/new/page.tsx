import type { Metadata } from "next";
import { CategoryForm } from "@/components/admin/CategoryForm";
import { NoAccess, PageHeader } from "@/components/admin/ui";
import { getDb } from "@/db";
import { listCategories, treeOrder } from "@/lib/admin/categories";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Add a category" };

export default async function NewCategoryPage() {
  const member = await requireStaff();
  if (!can(member, "products.edit"))
    return <NoAccess what="editing the catalogue" />;
  const all = treeOrder(await listCategories(await getDb()));
  return (
    <>
      <PageHeader
        title="Add a category"
        back={{ href: "/admin/categories", label: "All categories" }}
      />
      <CategoryForm category={null} all={all} edit />
    </>
  );
}
