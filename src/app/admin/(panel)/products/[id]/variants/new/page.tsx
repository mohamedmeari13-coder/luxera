import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { VariantForm } from "@/components/admin/VariantForm";
import { NoAccess, PageHeader } from "@/components/admin/ui";
import { getDb } from "@/db";
import { catalogChoices, loadProductEditor } from "@/lib/admin/products";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Add a variant" };

export default async function NewVariantPage({
  params,
}: PageProps<"/admin/products/[id]/variants/new">) {
  const member = await requireStaff();
  if (!can(member, "products.edit"))
    return <NoAccess what="editing products" />;
  const { id } = await params;
  const db = await getDb();
  const editor = await loadProductEditor(db, id);
  if (!editor) notFound();
  const { attributes } = await catalogChoices(db);
  return (
    <>
      <PageHeader
        title="Add a variant"
        back={{
          href: `/admin/products/${id}#variants`,
          label: editor.texts.en?.title ?? editor.product.sku,
        }}
        description="A new size, metal or colour of this piece. It starts with no stock: add pieces on the Inventory page."
      />
      <VariantForm
        productId={id}
        variant={null}
        attributes={attributes}
        edit
        costs={can(member, "products.costs")}
        canDelete={false}
      />
    </>
  );
}
