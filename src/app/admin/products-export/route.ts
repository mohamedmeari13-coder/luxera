import { cookies } from "next/headers";
import { getDb } from "@/db";
import { auditStaff } from "@/lib/audit";
import { exportCatalog } from "@/lib/admin/catalog-csv";
import { can, staffSession } from "@/lib/staff/core";
import { STAFF_COOKIE } from "@/lib/staff/session";

/** The catalogue as a CSV download, for staff who may see products. */
export async function GET() {
  const token = (await cookies()).get(STAFF_COOKIE)?.value;
  const db = await getDb();
  const session = token ? await staffSession(db, token) : null;
  if (!session || !can(session.member, "products.view"))
    return new Response("Sign in to the admin panel first.", { status: 401 });
  const withCost = can(session.member, "products.costs");
  const csv = await exportCatalog(db, withCost);
  await auditStaff(db, {
    action: "catalog.exported",
    actorUserId: session.member.id,
    entityType: "catalog",
    entityId: "products",
    after: { withCost },
  });
  const day = new Date().toISOString().slice(0, 10);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="products-${day}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
