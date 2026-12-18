import type { Metadata } from "next";
import Link from "next/link";
import {
  Empty,
  NoAccess,
  PageHeader,
  Pill,
  dateTime,
  table,
} from "@/components/admin/ui";
import { buttonClasses } from "@/components/ui/Button";
import { getDb } from "@/db";
import { adminCollections } from "@/lib/admin/collections";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Collections" };

export default async function CollectionsPage() {
  const member = await requireStaff();
  if (!can(member, "content.edit")) return <NoAccess what="collections" />;
  const collections = await adminCollections(await getDb());
  const now = new Date();
  return (
    <>
      <PageHeader
        title="Collections"
        description="Hand-picked selections, such as gifts for her or the bridal edit. A collection has its own page in the shop while switched on; a featured one is also shown on the homepage."
        actions={
          <Link
            href="/admin/content/collections/new"
            className={buttonClasses("solid", "sm")}
          >
            New collection
          </Link>
        }
      />
      {collections.length === 0 ? (
        <Empty>No collections yet.</Empty>
      ) : (
        <div className={table.wrap}>
          <table className={table.table}>
            <thead className={table.head}>
              <tr>
                <th className={table.th}>Name</th>
                <th className={table.th}>Pieces</th>
                <th className={table.th}>State</th>
                <th className={table.th}>Dates</th>
              </tr>
            </thead>
            <tbody>
              {collections.map((collection) => {
                const waiting =
                  collection.startsAt !== null && collection.startsAt > now;
                const over =
                  collection.endsAt !== null && collection.endsAt <= now;
                return (
                  <tr key={collection.id} className={table.row}>
                    <td className={table.td}>
                      <Link
                        href={`/admin/content/collections/${collection.id}`}
                        className={table.link}
                      >
                        {collection.title}
                      </Link>
                      {collection.isFeatured && (
                        <span className="ms-2 text-sm text-taupe">
                          Featured
                        </span>
                      )}
                    </td>
                    <td className={table.num}>{collection.pieces}</td>
                    <td className={table.td}>
                      {!collection.isActive ? (
                        <Pill>Off</Pill>
                      ) : over ? (
                        <Pill>Ended</Pill>
                      ) : waiting ? (
                        <Pill tone="topaz">Starts later</Pill>
                      ) : (
                        <Pill tone="emerald">In the shop</Pill>
                      )}
                    </td>
                    <td className={table.td}>
                      {collection.startsAt || collection.endsAt ? (
                        <span className="text-sm">
                          {collection.startsAt
                            ? dateTime.format(collection.startsAt)
                            : "Any time"}
                          {" to "}
                          {collection.endsAt
                            ? dateTime.format(collection.endsAt)
                            : "no end"}
                        </span>
                      ) : (
                        <span className="text-sm text-taupe">No dates</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
