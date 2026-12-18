import type { Metadata } from "next";
import { createProductAction } from "@/app/admin/actions/products";
import { AdminForm, Input, Select } from "@/components/admin/forms";
import { NoAccess, PageHeader, Panel } from "@/components/admin/ui";
import { getDb } from "@/db";
import { catalogChoices } from "@/lib/admin/products";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Add a piece" };

export default async function NewProductPage() {
  const member = await requireStaff();
  if (!can(member, "products.edit")) return <NoAccess what="adding products" />;
  const { categories } = await catalogChoices(await getDb());
  return (
    <>
      <PageHeader
        title="Add a piece"
        back={{ href: "/admin/products", label: "All products" }}
        description="Start with its English name and code. It is saved as a draft, out of the shop, until you publish it."
      />
      <Panel className="max-w-2xl">
        <AdminForm action={createProductAction} submit="Create draft">
          <Input label="English name" name="title" required maxLength={140} />
          <Input
            label="Product code (SKU)"
            name="sku"
            required
            maxLength={48}
            hint="Your own code, for example LX-RG-014. Letters, numbers and dashes."
            autoCapitalize="characters"
            spellCheck={false}
          />
          <Select
            label="Category"
            name="categoryId"
            options={[
              { value: "", label: "Choose later" },
              ...categories.map((category) => ({
                value: category.id,
                label: category.parentId ? `– ${category.name}` : category.name,
              })),
            ]}
          />
        </AdminForm>
      </Panel>
    </>
  );
}
