import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { getDb } from "@/db";
import * as s from "@/db/schema";
import { can, staffSession } from "@/lib/staff/core";
import { STAFF_COOKIE } from "@/lib/staff/session";

const extensions: Record<string, string> = {
  "application/pdf": "pdf",
  "image/gif": "gif",
  "image/png": "png",
};

/** A carrier's label or customs paper, downloaded by staff who may see orders. */
export async function GET(
  _request: Request,
  { params }: RouteContext<"/admin/labels/[id]">,
) {
  const { id } = await params;
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
  )
    return new Response("not found", { status: 404 });
  const token = (await cookies()).get(STAFF_COOKIE)?.value;
  const db = await getDb();
  const session = token ? await staffSession(db, token) : null;
  if (!session || !can(session.member, "orders.view"))
    return new Response("Sign in to the admin panel first.", { status: 401 });
  const [file] = await db
    .select({
      kind: s.shipmentDocuments.kind,
      contentType: s.shipmentDocuments.contentType,
      data: s.shipmentDocuments.data,
      tracking: s.shipments.trackingNumber,
    })
    .from(s.shipmentDocuments)
    .innerJoin(s.shipments, eq(s.shipments.id, s.shipmentDocuments.shipmentId))
    .where(eq(s.shipmentDocuments.id, id));
  if (!file) return new Response("not found", { status: 404 });
  const extension = extensions[file.contentType];
  const name = `${file.kind === "label" ? "label" : "customs"}-${(file.tracking ?? "parcel").replace(/[^A-Z0-9-]/gi, "")}.${extension ?? "bin"}`;
  return new Response(new Uint8Array(file.data), {
    headers: {
      "Content-Type": extension ? file.contentType : "application/octet-stream",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Content-Length": String(file.data.byteLength),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
