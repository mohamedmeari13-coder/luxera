"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { isLocale, type Locale } from "@/i18n/config";
import { fill, getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import {
  addToBag as addLine,
  removeLine,
  setLineQuantity,
} from "@/lib/bag/core";
import { currentBagId, ensureBag, openReturnedBag } from "@/lib/bag/session";
import { field, type FormState } from "@/lib/forms";
import { getDisplayCurrency } from "@/lib/preferences";
import { countAttempt } from "@/lib/security/rate-limit";
import { requestMeta } from "@/lib/security/request";
import { sha256 } from "@/lib/security/tokens";
import { signatureValid } from "@/lib/staff/secrets";

/*
 * Bag actions. The browser only says which piece and how many; whether it can be bought, how many
 * are left and what it costs are always decided here.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formLocale(formData: FormData): Locale {
  const value = formData.get("locale");
  return typeof value === "string" && isLocale(value) ? value : "en";
}

export async function addToBag(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const t = getDictionary(locale);
  const variantId = field(formData, "variantId");
  if (!UUID.test(variantId))
    return { status: "error", message: t.bag.notSellable };
  const db = await getDb();
  const meta = await requestMeta();
  const limit = await countAttempt(
    db,
    `bag:ip:${sha256(meta.ip ?? "unknown")}`,
    120,
    60,
  );
  if (!limit.allowed)
    return {
      status: "error",
      message: fill(t.account.tooManyAttempts, { minutes: 1 }),
    };

  const bagId = await ensureBag(locale, await getDisplayCurrency());
  const result = await addLine(db, bagId, variantId, 1);
  refresh();
  switch (result.kind) {
    case "added":
      return {
        status: "done",
        message: result.limited ? t.bag.allInBag : t.bag.added,
      };
    case "allInBag":
      return { status: "error", message: t.bag.allInBag };
    case "soldOut":
      return { status: "error", message: t.productPage.soldOutVariant };
    case "notSellable":
      return { status: "error", message: t.bag.notSellable };
  }
}

export async function updateBagLine(formData: FormData): Promise<void> {
  const lineId = field(formData, "lineId");
  const quantity = Number.parseInt(field(formData, "quantity"), 10);
  const bagId = await currentBagId();
  if (!bagId || !UUID.test(lineId) || !Number.isFinite(quantity)) return;
  await setLineQuantity(await getDb(), bagId, lineId, quantity);
  refresh();
}

export async function removeBagLine(formData: FormData): Promise<void> {
  const lineId = field(formData, "lineId");
  const bagId = await currentBagId();
  if (!bagId || !UUID.test(lineId)) return;
  await removeLine(await getDb(), bagId, lineId);
  refresh();
}

/** The button on the page a bag reminder links to: the bag opens in this browser. */
export async function openBagFromLink(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const t = getDictionary(locale).bagReturn;
  const cartId = field(formData, "c");
  if (
    !UUID.test(cartId) ||
    !signatureValid("cart", cartId, field(formData, "k"))
  )
    return { status: "error", message: t.invalid };
  const outcome = await openReturnedBag(cartId);
  const bag = localizePath(locale, "/bag");
  if (outcome === "opened") redirect(bag);
  if (outcome === "signIn")
    redirect(
      `${localizePath(locale, "/account/sign-in")}?next=${encodeURIComponent(bag)}`,
    );
  return { status: "error", message: t.gone };
}
