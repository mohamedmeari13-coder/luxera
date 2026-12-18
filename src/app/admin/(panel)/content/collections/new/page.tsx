import type { Metadata } from "next";
import { saveCollectionAction } from "@/app/admin/actions/content";
import { CollectionForm } from "@/components/admin/ContentForms";
import { NoAccess, PageHeader } from "@/components/admin/ui";
import { getDb } from "@/db";
import { rewardScopes } from "@/lib/admin/rewards";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "New collection" };

const empty = {
  title: "",
  slug: "",
  description: "",
  seoTitle: "",
  seoDescription: "",
};

export default async function NewCollectionPage() {
  const member = await requireStaff();
  if (!can(member, "content.edit")) return <NoAccess what="collections" />;
  const { products } = await rewardScopes(await getDb());
  return (
    <>
      <PageHeader
        title="New collection"
        back={{ href: "/admin/content/collections", label: "Collections" }}
      />
      <CollectionForm
        action={saveCollectionAction.bind(null, null)}
        submit="Save collection"
        pieces={products}
        initial={{
          code: "",
          isActive: false,
          isFeatured: false,
          startsAt: "",
          endsAt: "",
          sort: 0,
          productIds: [],
          texts: { en: empty, ar: empty, he: empty },
        }}
      />
    </>
  );
}
