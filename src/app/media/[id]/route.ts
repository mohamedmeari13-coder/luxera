import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import * as s from "@/db/schema";

/*
 * Uploaded photos. A photo never changes once stored (a new upload gets a new address), so browsers
 * and CDNs may keep it for a year.
 */
export async function GET(
  request: Request,
  { params }: RouteContext<"/media/[id]">,
) {
  const { id } = await params;
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
  )
    return new Response("not found", { status: 404 });
  const db = await getDb();
  const [file] = await db
    .select({
      contentType: s.mediaFiles.contentType,
      data: s.mediaFiles.data,
      sha256: s.mediaFiles.sha256,
    })
    .from(s.mediaFiles)
    .where(eq(s.mediaFiles.id, id));
  if (!file) return new Response("not found", { status: 404 });
  const etag = `"${file.sha256}"`;
  const headers = {
    "Content-Type": file.contentType,
    "Cache-Control": "public, max-age=31536000, immutable",
    ETag: etag,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  };
  if (request.headers.get("if-none-match") === etag)
    return new Response(null, { status: 304, headers });
  return new Response(new Uint8Array(file.data), {
    headers: { ...headers, "Content-Length": String(file.data.byteLength) },
  });
}
