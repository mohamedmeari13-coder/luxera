import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { VariantForm } from "@/components/admin/VariantForm";
import { NoAccess, PageHeader } from "@/components/admin/ui";
import { Notice } from "@/components/ui/Notice";
import { getDb } from "@/db";
import { catalogChoices, loadProductEditor } from "@/lib/admin/products";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Edit variant" };

export default async function VariantPage({
  params,
  searchParams,
}: PageProps<"/admin/products/[id]/variants/[variantId]">) {
  const member = await requireStaff();
  if (!can(member, "products.view")) return <NoAccess what="products" />;
  const { id, variantId } = await params;
  const query = await searchParams;
  const db = await getDb();
  const editor = await loadProductEditor(db, id);
  const variant = editor?.variants.find((row) => row.id === variantId);
  if (!editor || !variant) notFound();
  const { attributes } = await catalogChoices(db);
  return (
    <>
      <PageHeader
        title={variant.sku}
        back={{
          href: `/admin/products/${id}#variants`,
          label: editor.texts.en?.title ?? editor.product.sku,
        }}
        description={`${variant.onHand} on hand, ${variant.reserved} held for unpaid orders.`}
      />
      {query.created && (
        <Notice tone="emerald">
          Variant created. Add its stock on the Inventory page.
        </Notice>
      )}
      <VariantForm
        productId={id}
        variant={variant}
        attributes={attributes}
        edit={can(member, "products.edit")}
        costs={can(member, "products.costs")}
        canDelete={can(member, "products.edit")}
      />
    </>
  );
}
