"use server";

import { and, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { addresses } from "@/db/schema";
import { isLocale, type Locale } from "@/i18n/config";
import { fill, getDictionary } from "@/i18n/dictionaries";
import * as book from "@/lib/account/addresses";
import { getSession } from "@/lib/auth/session";
import { reconcileBag, viewBag } from "@/lib/bag/core";
import { currentBagId } from "@/lib/bag/session";
import {
  bagDiscount,
  deliveryCountries,
  deliveryOptions,
  readDraft,
  saveDraft,
} from "@/lib/checkout/core";
import { field, isEmail, type FormState } from "@/lib/forms";
import { normalizeCode } from "@/lib/marketing/discounts";
import { loyaltySettings } from "@/lib/marketing/loyalty-settings";
import { couponProblemText } from "@/lib/marketing/text";
import { channelsAvailable } from "@/lib/messages/service";
import { formatMoney } from "@/lib/money/format";
import { countAttempt } from "@/lib/security/rate-limit";
import { sha256 } from "@/lib/security/tokens";
import { getDisplayCurrency } from "@/lib/preferences";
import { checkoutPricer } from "@/lib/shipping/service";

/*
 * Checkout steps. Each saves one part of the checkout on the bag and returns to the checkout page,
 * which works out the next step. Nothing here takes payment or creates an order: that is phase D.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formLocale(formData: FormData): Locale {
  const value = formData.get("locale");
  return typeof value === "string" && isLocale(value) ? value : "en";
}

/** The visitor's bag with its quantities brought in line with stock, or a trip back to the bag. */
async function checkoutBag(locale: Locale) {
  const bagId = await currentBagId();
  if (!bagId) redirect(`/${locale}/bag`);
  const db = await getDb();
  await reconcileBag(db, bagId);
  const view = await viewBag(db, bagId, locale, await getDisplayCurrency());
  if (!view.ready) redirect(`/${locale}/bag`);
  return { db, bagId, view };
}

const backToCheckout = (locale: Locale): never =>
  redirect(`/${locale}/checkout`);

export async function saveCheckoutEmail(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const { db, bagId } = await checkoutBag(locale);
  const email = field(formData, "email").toLowerCase();
  if (!isEmail(email))
    return {
      status: "error",
      fields: { email: getDictionary(locale).forms.emailInvalid },
      values: { email },
    };
  await saveDraft(db, bagId, {
    email,
    reminder: formData.get("reminder") === "on",
  });
  return backToCheckout(locale);
}

export async function saveCheckoutAddress(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const dict = getDictionary(locale);
  const { db, bagId } = await checkoutBag(locale);
  const open = await deliveryCountries(db);
  const rules = (await book.countryRules(db, true)).filter((rule) =>
    open.includes(rule.code),
  );
  const { address, fields, values } = book.readAddress(formData, dict, rules);
  if (!address)
    return {
      status: "error",
      fields,
      values: {
        ...values,
        saveToBook: formData.get("saveToBook") === "on" ? "on" : "",
        updates: field(formData, "updates"),
      },
    };
  const session = await getSession();
  if (session && formData.get("saveToBook") === "on") {
    // Kept in the address book too, unless the book is full (checkout goes on either way).
    await book.saveAddress(db, session.customer.id, address, {
      makeDefault: false,
    });
  }
  const updates = field(formData, "updates");
  const offered = channelsAvailable();
  await saveDraft(db, bagId, {
    address,
    updates:
      address.phone &&
      (updates === "sms" || updates === "whatsapp") &&
      offered[updates]
        ? updates
        : null,
  });
  return backToCheckout(locale);
}

/** Delivers to one of the customer's saved addresses. */
export async function deliverToSavedAddress(formData: FormData): Promise<void> {
  const locale = formLocale(formData);
  const session = await getSession();
  const { db, bagId } = await checkoutBag(locale);
  const id = field(formData, "addressId");
  if (!session || !UUID.test(id)) return backToCheckout(locale);
  const [row] = await db
    .select()
    .from(addresses)
    .where(
      and(eq(addresses.id, id), eq(addresses.userId, session.customer.id)),
    );
  if (!row || !(await deliveryCountries(db)).includes(row.countryCode))
    return backToCheckout(locale);
  await saveDraft(db, bagId, {
    address: {
      fullName: row.fullName,
      company: row.company ?? undefined,
      line1: row.line1,
      line2: row.line2 ?? undefined,
      city: row.city,
      region: row.region ?? undefined,
      postalCode: row.postalCode ?? undefined,
      countryCode: row.countryCode,
      phone: row.phone ?? undefined,
    },
  });
  return backToCheckout(locale);
}

export async function chooseDeliveryMethod(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const { db, bagId, view } = await checkoutBag(locale);
  const draft = await readDraft(db, bagId);
  if (!draft.address) return backToCheckout(locale);
  const { options } = await deliveryOptions(
    db,
    draft.address,
    view,
    locale,
    checkoutPricer(db),
  );
  const chosen = options.find(
    (option) => option.id === field(formData, "methodId"),
  );
  if (!chosen)
    return {
      status: "error",
      message: getDictionary(locale).checkout.chooseMethod,
    };
  await saveDraft(db, bagId, { methodId: chosen.id, currency: view.currency });
  return backToCheckout(locale);
}

// ---------------------------------------------------------------- discount code and points

/** Checks the code against the bag now and keeps it only if it works. */
export async function applyCouponCode(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const t = getDictionary(locale).rewards;
  const { db, bagId, view } = await checkoutBag(locale);
  const code = normalizeCode(field(formData, "code")).slice(0, 40);
  if (!code)
    return {
      status: "error",
      fields: { code: t.codeUnknown },
      values: { code },
    };
  // Codes are short: limit guessing.
  const tries = await countAttempt(db, `coupon:${sha256(bagId)}`, 10, 600);
  if (!tries.allowed)
    return {
      status: "error",
      fields: { code: t.codeLimited },
      values: { code },
    };
  const session = await getSession();
  const draft = await readDraft(db, bagId);
  const result = await bagDiscount(
    db,
    view,
    { ...draft, couponCode: code },
    {
      userId: session?.customer.id ?? null,
      email: session?.customer.email ?? draft.email,
    },
    null,
  );
  if (!result.coupon) {
    const minimum =
      result.minimumMinor !== null
        ? formatMoney(result.minimumMinor, view.currency, locale)
        : null;
    return {
      status: "error",
      fields: {
        code: couponProblemText(t, result.couponProblem ?? "unknown", minimum),
      },
      values: { code },
    };
  }
  await saveDraft(db, bagId, { couponCode: result.coupon.code });
  return backToCheckout(locale);
}

export async function removeCouponCode(formData: FormData): Promise<void> {
  const locale = formLocale(formData);
  const { db, bagId } = await checkoutBag(locale);
  await saveDraft(db, bagId, { couponCode: null });
  return backToCheckout(locale);
}

/** How many points to spend; the summary then shows how many the rules allow. */
export async function choosePoints(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const locale = formLocale(formData);
  const t = getDictionary(locale).rewards;
  const session = await getSession();
  if (!session) redirect(`/${locale}/account/sign-in`);
  const { db, bagId } = await checkoutBag(locale);
  const raw = field(formData, "points").replace(/[^\d]/g, "");
  const points = raw ? Math.min(Number(raw), 10_000_000) : 0;
  const settings = await loyaltySettings(db);
  if (points > 0 && points < settings.minRedeem)
    return {
      status: "error",
      fields: {
        points: fill(t.pointsMinimum, { points: String(settings.minRedeem) }),
      },
      values: { points: raw },
    };
  await saveDraft(db, bagId, { pointsToUse: points });
  return backToCheckout(locale);
}

export async function stopUsingPoints(formData: FormData): Promise<void> {
  const locale = formLocale(formData);
  const { db, bagId } = await checkoutBag(locale);
  await saveDraft(db, bagId, { pointsToUse: 0 });
  return backToCheckout(locale);
}
