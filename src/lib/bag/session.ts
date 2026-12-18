import "server-only";
import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { cache } from "react";
import { getDb } from "@/db";
import * as s from "@/db/schema";
import type { Locale } from "@/i18n/config";
import { getSession } from "@/lib/auth/session";
import type { CurrencyCode } from "@/lib/money/currencies";
import { newToken, sha256 } from "@/lib/security/tokens";
import {
  adoptBag,
  bagPieceCount,
  createBag,
  findBag,
  takeOverGuestBag,
  type BagOwner,
} from "./core";

/*
 * Which bag belongs to this visitor: a signed-in customer's own, else the one named by the guest
 * cookie (a random token; the database keeps only its hash). Guests get a bag on their first "Add".
 */
const secure = process.env.NODE_ENV === "production";
export const BAG_COOKIE = secure ? "__Host-lux_bag" : "lux_bag";
const BAG_DAYS = 60;

async function owner(): Promise<BagOwner> {
  const session = await getSession();
  if (session) return { userId: session.customer.id, tokenHash: null };
  const token = (await cookies()).get(BAG_COOKIE)?.value;
  return {
    userId: null,
    tokenHash:
      token && /^[A-Za-z0-9_-]{20,100}$/.test(token) ? sha256(token) : null,
  };
}

export const currentBagId = cache(async (): Promise<string | null> =>
  findBag(await getDb(), await owner()),
);

/** The visitor's bag, created when there is none (server actions only: it may set the cookie). */
export async function ensureBag(
  locale: Locale,
  currency: CurrencyCode,
): Promise<string> {
  const db = await getDb();
  const who = await owner();
  const existing = await findBag(db, who);
  if (existing) return existing;
  if (who.userId) return createBag(db, who, locale, currency);
  const token = newToken();
  (await cookies()).set(BAG_COOKIE, token, {
    path: "/",
    httpOnly: true,
    secure,
    sameSite: "lax",
    maxAge: BAG_DAYS * 24 * 60 * 60,
  });
  return createBag(
    db,
    { userId: null, tokenHash: sha256(token) },
    locale,
    currency,
  );
}

/** After sign-in: the guest bag joins the customer's, and the guest cookie is dropped. */
export async function adoptGuestBag(userId: string): Promise<void> {
  const jar = await cookies();
  const token = jar.get(BAG_COOKIE)?.value;
  if (!token) return;
  const db = await getDb();
  const guest = await findBag(db, { userId: null, tokenHash: sha256(token) });
  if (guest) await adoptBag(db, guest, userId);
  jar.delete(BAG_COOKIE);
}

/** Pieces in the visitor's bag, for the header. */
export async function currentBagCount(): Promise<number> {
  const id = await currentBagId();
  return id ? bagPieceCount(await getDb(), id) : 0;
}

/**
 * The link in a bag reminder, pressed: the bag opens in this browser. A guest bag moves here (any
 * other guest bag in this browser is poured into it); a customer's bag needs that customer signed in.
 */
export async function openReturnedBag(
  cartId: string,
): Promise<"opened" | "signIn" | "gone"> {
  const db = await getDb();
  const [cart] = await db
    .select({
      id: s.carts.id,
      status: s.carts.status,
      userId: s.carts.userId,
    })
    .from(s.carts)
    .where(eq(s.carts.id, cartId));
  if (!cart || cart.status !== "active") return "gone";
  const session = await getSession();
  if (cart.userId)
    return session?.customer.id === cart.userId ? "opened" : "signIn";
  if (session) {
    await adoptBag(db, cart.id, session.customer.id);
    return "opened";
  }
  const jar = await cookies();
  const token = jar.get(BAG_COOKIE)?.value;
  const here =
    token && /^[A-Za-z0-9_-]{20,100}$/.test(token)
      ? await findBag(db, { userId: null, tokenHash: sha256(token) })
      : null;
  if (here === cart.id) return "opened";
  const fresh = newToken();
  await takeOverGuestBag(db, cart.id, here, sha256(fresh));
  jar.set(BAG_COOKIE, fresh, {
    path: "/",
    httpOnly: true,
    secure,
    sameSite: "lax",
    maxAge: BAG_DAYS * 24 * 60 * 60,
  });
  return "opened";
}
