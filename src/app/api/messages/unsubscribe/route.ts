import { getDb } from "@/db";
import { env } from "@/lib/env";
import { unsubscribe, unsubscribeTargetValid } from "@/lib/messages/consent";

/*
 * One-click unsubscribe (RFC 8058): mail programs POST here from the List-Unsubscribe header of a
 * marketing email, and the person stops receiving marketing on every channel. The link is signed,
 * so nobody can unsubscribe someone else. A GET (a person opening the address) goes to the page,
 * which asks before doing anything, since link checkers open links too.
 */

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const query = new URL(request.url).searchParams;
  const who = query.get("t");
  if (!unsubscribeTargetValid(who, query.get("k")))
    return new Response("forbidden", { status: 403 });
  await unsubscribe(await getDb(), who);
  return new Response(null, { status: 200 });
}

export function GET(request: Request) {
  const url = new URL(request.url);
  return Response.redirect(
    new URL(`/unsubscribe${url.search}`, env().APP_URL),
    303,
  );
}
