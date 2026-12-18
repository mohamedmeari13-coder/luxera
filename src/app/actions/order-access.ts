"use server";

import { cookies } from "next/headers";
import { getDb } from "@/db";
import {
  ORDER_ACCESS_DAYS,
  isAccessToken,
  orderAccessCookie,
} from "@/lib/orders/access";
import { canView, loadOrder } from "@/lib/orders/core";

const NUMBER = /^LX-[2-9A-HJ-NP-Z]{6}$/;

/** Keeps a valid order link's key in a cookie for that order, so the address can drop it. */
export async function keepOrderAccess(
  number: string,
  token: string,
): Promise<boolean> {
  if (!NUMBER.test(number) || !isAccessToken(token)) return false;
  const order = await loadOrder(await getDb(), { number });
  if (
    !order ||
    !canView(order, { userId: null, accessToken: token, cartId: null })
  )
    return false;
  (await cookies()).set(orderAccessCookie(number), token, {
    path: "/",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: ORDER_ACCESS_DAYS * 24 * 60 * 60,
  });
  return true;
}
