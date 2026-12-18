"use server";

import { getDb } from "@/db";
import { isLocale, type Locale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { getSession } from "@/lib/auth/session";
import { currentBagId } from "@/lib/bag/session";
import { field, type FormState } from "@/lib/forms";
import { orderAccessToken } from "@/lib/orders/access";
import { canView, loadOrder } from "@/lib/orders/core";
import {
  orderArrived,
  reviewProblem,
  ReviewRefused,
  saveReview,
  type ReviewDraft,
} from "@/lib/reviews/core";
import { countAttempt } from "@/lib/security/rate-limit";
import { sha256 } from "@/lib/security/tokens";

const NUMBER = /^LX-[2-9A-HJ-NP-Z]{6}$/;

function formLocale(formData: FormData): Locale {
  const value = formData.get("locale");
  return typeof value === "string" && isLocale(value) ? value : "en";
}

/** One review for one piece of an order that arrived. Who may write it is checked again here. */
export async function submitReview(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const t = getDictionary(locale).reviews;
  const number = field(formData, "number");
  const itemId = field(formData, "item");
  const values = {
    rating: field(formData, "rating"),
    title: field(formData, "title"),
    body: field(formData, "body"),
    authorName: field(formData, "authorName"),
  };
  if (!NUMBER.test(number)) return { status: "error", message: t.cannot };
  const db = await getDb();
  const order = await loadOrder(db, { number });
  const [session, bagId] = await Promise.all([getSession(), currentBagId()]);
  const access = await orderAccessToken(number, field(formData, "k"));
  if (
    !order ||
    !canView(order, {
      userId: session?.customer.id ?? null,
      accessToken: access,
      cartId: bagId ?? null,
    })
  )
    return { status: "error", message: t.cannot };
  const item = order.items.find((line) => line.id === itemId);
  if (!item || !item.productId) return { status: "error", message: t.cannot };
  if (!orderArrived(order)) return { status: "error", message: t.notYet };

  const draft: ReviewDraft = {
    rating: /^[1-5]$/.test(values.rating) ? Number(values.rating) : 0,
    title: values.title.replace(/\s+/g, " ").trim() || null,
    body: values.body.replace(/\r\n/g, "\n").trim(),
    authorName: values.authorName.replace(/\s+/g, " ").trim(),
  };
  const problem = reviewProblem(draft);
  if (problem) {
    const [name, message] = {
      rating: ["rating", t.problemRating],
      title: ["title", t.problemTitle],
      bodyShort: ["body", t.problemBodyShort],
      bodyLong: ["body", t.problemBodyLong],
      authorName: ["authorName", t.problemName],
    }[problem];
    return { status: "error", fields: { [name!]: message! }, values };
  }
  const tries = await countAttempt(db, `review:${sha256(order.id)}`, 20, 3600);
  if (!tries.allowed) return { status: "error", message: t.limited, values };
  try {
    await saveReview(db, {
      orderId: order.id,
      orderItemId: item.id,
      userId: order.userId,
      locale,
      draft,
    });
  } catch (error) {
    if (error instanceof ReviewRefused)
      return { status: "error", message: t.cannot, values };
    throw error;
  }
  return { status: "done", message: t.thanks };
}
