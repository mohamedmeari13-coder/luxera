import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { StockForm } from "@/components/admin/StockForm";
import {
  Empty,
  NoAccess,
  PageHeader,
  Panel,
  dateTime,
  table,
} from "@/components/admin/ui";
import { getDb } from "@/db";
import { reasonLabels, stockHistory } from "@/lib/admin/inventory";
import { loadProductEditor } from "@/lib/admin/products";
import { cn } from "@/lib/cn";
import { eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Stock history" };

const signed = (n: number) => (n > 0 ? `+${n}` : n === 0 ? "" : String(n));

export default async function StockHistoryPage({
  params,
}: PageProps<"/admin/inventory/[variantId]">) {
  const member = await requireStaff();
  if (!can(member, "products.view")) return <NoAccess what="stock" />;
  const { variantId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(variantId)) notFound();
  const db = await getDb();
  const [variant] = await db
    .select({ productId: s.productVariants.productId })
    .from(s.productVariants)
    .where(eq(s.productVariants.id, variantId));
  if (!variant) notFound();
  const editor = await loadProductEditor(db, variant.productId);
  const row = editor?.variants.find((v) => v.id === variantId);
  if (!editor || !row) notFound();
  const history = await stockHistory(db, variantId);
  return (
    <>
      <PageHeader
        title={row.sku}
        back={{ href: "/admin/inventory", label: "Inventory" }}
        description={
          <>
            <Link
              href={`/admin/products/${editor.product.id}#variants`}
              className={table.link}
            >
              {editor.texts.en?.title ?? editor.product.sku}
            </Link>
            . {row.onHand} on hand, {row.reserved} held,{" "}
            {row.onHand - row.reserved} free to sell.
          </>
        }
      />
      {can(member, "inventory.adjust") && (
        <Panel title="Change the stock">
          <StockForm variantId={variantId} label={row.sku} />
        </Panel>
      )}
      <Panel
        title="History"
        description="The latest 100 changes, newest first."
      >
        {history.length === 0 ? (
          <Empty>No changes yet.</Empty>
        ) : (
          <div className={table.wrap}>
            <table className={table.table}>
              <thead className={table.head}>
                <tr>
                  <th className={table.th}>When</th>
                  <th className={table.th}>What</th>
                  <th className={cn(table.th, "text-right")}>On hand</th>
                  <th className={cn(table.th, "text-right")}>Held</th>
                  <th className={table.th}>By</th>
                </tr>
              </thead>
              <tbody>
                {history.map((move) => (
                  <tr key={move.id} className={table.row}>
                    <td className={cn(table.td, "whitespace-nowrap")}>
                      {dateTime.format(move.createdAt)}
                    </td>
                    <td className={table.td}>
                      {reasonLabels[move.reason] ?? move.reason}
                      {move.orderNumber && (
                        <>
                          {", order "}
                          <Link
                            href={`/admin/orders/${move.orderNumber}`}
                            className={table.link}
                          >
                            {move.orderNumber}
                          </Link>
                        </>
                      )}
                      {move.note && (
                        <span className="block text-sm text-taupe">
                          {move.note}
                        </span>
                      )}
                    </td>
                    <td className={table.num}>{signed(move.onHandDelta)}</td>
                    <td className={table.num}>{signed(move.reservedDelta)}</td>
                    <td className={table.td}>
                      {move.actor ??
                        (move.referenceType === "order" ? "The shop" : "—")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}
