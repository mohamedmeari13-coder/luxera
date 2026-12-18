import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import * as s from "@/db/schema";
import { MAX_UPLOAD_BYTES, PhotoRefused, storePhoto } from "@/lib/admin/media";
import { addProductImage } from "@/lib/admin/products";
import { countAttempt } from "@/lib/security/rate-limit";
import { can, staffSession } from "@/lib/staff/core";
import { STAFF_COOKIE } from "@/lib/staff/session";

/*
 * Photo uploads from the panel. Staff only (the staff cookie is SameSite=Strict, and the request must
 * come from this site's own pages). A product photo needs permission to edit products and is added
 * to the piece; a banner photo (marketing) or an article cover (content) is only stored, and its id
 * goes back to the form that saves it.
 */
const answer = (
  status: number,
  message: string,
  photo?: { id: string; width: number; height: number },
) => Response.json({ ok: status === 200, message, photo }, { status });

const purposes = ["product", "banner", "article"] as const;
type Purpose = (typeof purposes)[number];
const refusal: Record<Purpose, string> = {
  product: "Your role does not include editing products.",
  banner: "Your role does not include banners.",
  article: "Your role does not include editing content.",
};

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const host =
    request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !host || new URL(origin).host !== host)
    return answer(403, "This upload did not come from the admin panel.");
  const token = (await cookies()).get(STAFF_COOKIE)?.value;
  const db = await getDb();
  const session = token ? await staffSession(db, token) : null;
  if (!session) return answer(401, "Your sign-in has ended. Sign in again.");
  const purpose = new URL(request.url).searchParams.get("for") ?? "product";
  if (!(purposes as readonly string[]).includes(purpose))
    return answer(400, "Unknown upload.");
  const use = purpose as Purpose;
  const allowed =
    use === "product"
      ? can(session.member, "products.edit")
      : use === "banner"
        ? can(session.member, "marketing.manage")
        : can(session.member, "content.edit");
  if (!allowed) return answer(403, refusal[use]);
  // A browser always states the size of a form upload; without it the size could not be checked.
  const length = Number(request.headers.get("content-length") ?? "");
  if (!Number.isFinite(length) || length <= 0)
    return answer(411, "The upload was not complete. Try again.");
  if (length > MAX_UPLOAD_BYTES + 64 * 1024)
    return answer(
      413,
      "The photo is larger than 20 MB. Export a smaller copy.",
    );
  const limit = await countAttempt(
    db,
    `media-upload:${session.member.id}`,
    200,
    600,
  );
  if (!limit.allowed)
    return answer(429, "Too many uploads at once. Wait a few minutes.");

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return answer(400, "The upload was not complete. Try again.");
  }
  const file = form.get("file");
  if (!(file instanceof File)) return answer(400, "Choose a photo.");
  if (use !== "product") {
    try {
      const media = await storePhoto(
        db,
        Buffer.from(await file.arrayBuffer()),
        file.name,
        session.member.id,
      );
      return answer(200, `${file.name} uploaded.`, media);
    } catch (error) {
      if (error instanceof PhotoRefused)
        return answer(422, `${file.name}: ${error.message}`);
      throw error;
    }
  }
  const productId = form.get("productId");
  if (typeof productId !== "string") return answer(400, "Choose a photo.");
  const [product] = /^[0-9a-f-]{36}$/i.test(productId)
    ? await db
        .select({ id: s.products.id })
        .from(s.products)
        .where(eq(s.products.id, productId))
    : [];
  if (!product) return answer(404, "This piece no longer exists.");
  try {
    const media = await storePhoto(
      db,
      Buffer.from(await file.arrayBuffer()),
      file.name,
      session.member.id,
    );
    await addProductImage(db, product.id, media, session.member.id);
    return answer(200, `${file.name} added.`);
  } catch (error) {
    if (error instanceof PhotoRefused)
      return answer(422, `${file.name}: ${error.message}`);
    throw error;
  }
}
