import type { Metadata } from "next";
import Link from "next/link";
import {
  Empty,
  NoAccess,
  PageHeader,
  Pill,
  table,
} from "@/components/admin/ui";
import { buttonClasses } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { getDb } from "@/db";
import { listCategories, treeOrder } from "@/lib/admin/categories";
import { cn } from "@/lib/cn";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Categories" };

export default async function CategoriesPage({
  searchParams,
}: PageProps<"/admin/categories">) {
  const member = await requireStaff();
  if (!can(member, "products.view")) return <NoAccess what="the catalogue" />;
  const query = await searchParams;
  const categories = treeOrder(await listCategories(await getDb()));
  return (
    <>
      <PageHeader
        title="Categories"
        description="The shop's menu, in the order shown. A category with pieces can be hidden but not deleted."
        actions={
          can(member, "products.edit") ? (
            <Link
              href="/admin/categories/new"
              className={buttonClasses("solid", "sm")}
            >
              Add a category
            </Link>
          ) : null
        }
      />
      {query.deleted && (
        <Notice tone="emerald">The category was deleted.</Notice>
      )}
      {categories.length === 0 ? (
        <Empty>No categories yet.</Empty>
      ) : (
        <div className={table.wrap}>
          <table className={table.table}>
            <thead className={table.head}>
              <tr>
                <th className={table.th}>Category</th>
                <th className={table.th}>Arabic</th>
                <th className={table.th}>Hebrew</th>
                <th className={cn(table.th, "text-right")}>Pieces</th>
                <th className={table.th}>Shown</th>
              </tr>
            </thead>
            <tbody>
              {categories.map((category) => (
                <tr key={category.id} className={table.row}>
                  <td className={cn(table.td, category.parentId && "ps-10")}>
                    <Link
                      href={`/admin/categories/${category.id}`}
                      className={table.link}
                    >
                      {category.texts.en?.name ?? category.code}
                    </Link>
                    <span className="block text-sm text-taupe">
                      {category.code}
                    </span>
                  </td>
                  <td className={table.td} lang="ar" dir="rtl">
                    {category.texts.ar?.name ?? (
                      <span className="text-taupe">—</span>
                    )}
                  </td>
                  <td className={table.td} lang="he" dir="rtl">
                    {category.texts.he?.name ?? (
                      <span className="text-taupe">—</span>
                    )}
                  </td>
                  <td className={table.num}>{category.products}</td>
                  <td className={table.td}>
                    {category.isActive ? (
                      <Pill tone="emerald">Shown</Pill>
                    ) : (
                      <Pill tone="topaz">Hidden</Pill>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
