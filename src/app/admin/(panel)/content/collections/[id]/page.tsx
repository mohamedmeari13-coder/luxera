import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  deleteCollectionAction,
  movePieceAction,
  saveCollectionAction,
} from "@/app/admin/actions/content";
import { CollectionForm } from "@/components/admin/ContentForms";
import { AdminForm } from "@/components/admin/forms";
import {
  Empty,
  NoAccess,
  PageHeader,
  Panel,
  Pill,
  table,
} from "@/components/admin/ui";
import { Notice } from "@/components/ui/Notice";
import { getDb } from "@/db";
import { localizePath } from "@/i18n/negotiate";
import { collectionForEdit } from "@/lib/admin/collections";
import { israelInput } from "@/lib/admin/parse";
import { rewardScopes } from "@/lib/admin/rewards";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Collection" };

export default async function CollectionPage({
  params,
  searchParams,
}: PageProps<"/admin/content/collections/[id]">) {
  const member = await requireStaff();
  if (!can(member, "content.edit")) return <NoAccess what="collections" />;
  const { id } = await params;
  const { saved } = await searchParams;
  const db = await getDb();
  const [found, scopes] = await Promise.all([
    collectionForEdit(db, id),
    rewardScopes(db),
  ]);
  if (!found) notFound();
  const { collection, texts, pieces } = found;
  return (
    <>
      <PageHeader
        title={texts.en.title || collection.code}
        back={{ href: "/admin/content/collections", label: "Collections" }}
        actions={
          collection.isActive ? (
            <span className="flex items-center gap-3">
              <Pill tone="emerald">Switched on</Pill>
              <Link
                href={localizePath("en", `/collections/${texts.en.slug}`)}
                className={table.link}
                target="_blank"
              >
                Open in the shop
              </Link>
            </span>
          ) : (
            <Pill>Off</Pill>
          )
        }
      />
      {saved === "1" && <Notice tone="emerald">Collection created.</Notice>}
      <CollectionForm
        action={saveCollectionAction.bind(null, collection.id)}
        submit="Save collection"
        pieces={scopes.products}
        initial={{
          code: collection.code,
          isActive: collection.isActive,
          isFeatured: collection.isFeatured,
          startsAt: israelInput(collection.startsAt),
          endsAt: israelInput(collection.endsAt),
          sort: collection.sort,
          productIds: pieces.map((piece) => piece.productId),
          texts,
        }}
      />
      <Panel
        title="Order in the shop"
        description="The collection's page shows its pieces in this order (when sorted by Featured, the default)."
      >
        {pieces.length === 0 ? (
          <Empty>No pieces yet. Tick them above and save.</Empty>
        ) : (
          <ol className="flex flex-col divide-y divide-line border border-line bg-ivory">
            {pieces.map((piece, index) => (
              <li
                key={piece.productId}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-2"
              >
                <span className="flex items-baseline gap-3">
                  <span className="w-6 text-end text-sm tabular-nums text-taupe">
                    {index + 1}
                  </span>
                  <span>{piece.title ?? piece.sku}</span>
                  <span className="text-sm text-taupe" dir="ltr">
                    {piece.sku}
                  </span>
                </span>
                <span className="flex gap-2">
                  {index > 0 && (
                    <AdminForm
                      inline
                      variant="outline"
                      submit="Move up"
                      action={movePieceAction.bind(
                        null,
                        collection.id,
                        piece.productId,
                        "up",
                      )}
                    />
                  )}
                  {index < pieces.length - 1 && (
                    <AdminForm
                      inline
                      variant="outline"
                      submit="Move down"
                      action={movePieceAction.bind(
                        null,
                        collection.id,
                        piece.productId,
                        "down",
                      )}
                    />
                  )}
                </span>
              </li>
            ))}
          </ol>
        )}
      </Panel>
      <Panel title="Delete">
        <AdminForm
          action={deleteCollectionAction.bind(null, collection.id)}
          submit="Delete collection"
          variant="outline"
          confirm="The collection and its page are removed. The pieces themselves stay in the shop. This cannot be undone."
        />
      </Panel>
    </>
  );
}
