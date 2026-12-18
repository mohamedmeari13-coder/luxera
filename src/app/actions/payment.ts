"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { isLocale, type Locale } from "@/i18n/config";
import { fill, getDictionary } from "@/i18n/dictionaries";
import { getSession } from "@/lib/auth/session";
import { reconcileBag, viewBag } from "@/lib/bag/core";
import { currentBagId } from "@/lib/bag/session";
import {
  bagDiscount,
  bagTax,
  deliveryOptions,
  quote,
  readDraft,
} from "@/lib/checkout/core";
import { env } from "@/lib/env";
import { field } from "@/lib/forms";
import { RewardRefused } from "@/lib/marketing/loyalty";
import { OutOfStock, placeOrder } from "@/lib/orders/core";
import { providerNames } from "@/lib/payments/capabilities";
import {
  beginPayment,
  PaymentStartFailed,
  stopReplacedOrders,
} from "@/lib/payments/core";
import { availableProviders, paymentMode } from "@/lib/payments/registry";
import { resolver } from "@/lib/payments/service";
import { getDisplayCurrency } from "@/lib/preferences";
import { countAttempt } from "@/lib/security/rate-limit";
import { sha256 } from "@/lib/security/tokens";
import { checkoutPricer } from "@/lib/shipping/service";
import { storeCountry } from "@/lib/tax/settings";

/*
 * Pay: writes the order from the bag (holding its pieces), opens a payment with the chosen provider
 * and sends the customer to that provider's secure page. Nothing here marks anything paid: only the
 * provider's confirmation does, through the webhook or a server-to-server check (lib/payments/core).
 */

export type PayState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "redirect"; url: string }
  | { status: "post"; url: string; fields: Record<string, string> };

const formLocale = (formData: FormData): Locale => {
  const value = formData.get("locale");
  return typeof value === "string" && isLocale(value) ? value : "en";
};

export async function startPayment(
  _: PayState,
  formData: FormData,
): Promise<PayState> {
  const locale = formLocale(formData);
  const dict = getDictionary(locale);
  const t = dict.checkout;
  const bagId = await currentBagId();
  if (!bagId) redirect(`/${locale}/bag`);
  const db = await getDb();

  const limit = await countAttempt(db, `pay:${sha256(bagId)}`, 10, 600);
  if (!limit.allowed) return { status: "error", message: t.payLimited };

  await reconcileBag(db, bagId);
  const view = await viewBag(db, bagId, locale, await getDisplayCurrency());
  if (!view.ready || view.lines.some((line) => line.lowered))
    return { status: "error", message: t.bagChanged };
  const session = await getSession();
  const draft = await readDraft(db, bagId);
  const email = session?.customer.email ?? draft.email;
  const address = draft.address;
  if (!email || !address) redirect(`/${locale}/checkout`);
  const { options } = await deliveryOptions(
    db,
    address,
    view,
    locale,
    checkoutPricer(db),
  );
  const method = options.find((option) => option.id === draft.methodId);
  if (!method) redirect(`/${locale}/checkout`);
  const discount = await bagDiscount(
    db,
    view,
    draft,
    { userId: session?.customer.id ?? null, email },
    method,
  );
  const tax = await bagTax(db, view, address.countryCode, method, discount);
  const totals = quote(view, method, tax, discount);
  // The customer pays exactly the total on the button: if a price or tax moved since, they see it first.
  if (field(formData, "total") !== String(totals.totalMinor))
    return { status: "error", message: t.priceChanged };
  const crossesBorder = address.countryCode !== (await storeCountry(db));

  const providers = await availableProviders(db, {
    currency: view.currency,
    countryCode: address.countryCode,
    phone: address.phone ?? null,
    customerName: address.fullName,
  });
  const chosen = providers.find(
    (provider) => provider.code === field(formData, "provider"),
  );
  if (!chosen) return { status: "error", message: t.chooseProvider };

  let placed;
  try {
    placed = await placeOrder(db, {
      cartId: bagId,
      view,
      email,
      address,
      method,
      userId: session?.customer.id ?? null,
      locale,
      tax,
      incoterm: crossesBorder ? method.incoterm : null,
      updatesChannel: draft.updates,
      discount,
    });
  } catch (error) {
    if (error instanceof OutOfStock)
      return { status: "error", message: t.bagChanged };
    // The last use of the code went to someone else a moment ago, or the points were spent.
    if (error instanceof RewardRefused)
      return { status: "error", message: t.priceChanged };
    throw error;
  }
  await stopReplacedOrders(db, placed.replacedOrderIds, resolver);

  try {
    const started = await beginPayment(
      db,
      {
        orderId: placed.orderId,
        provider: chosen.code,
        mode: paymentMode(),
        locale,
        baseUrl: env().APP_URL,
        accessToken: placed.accessToken,
        maxInstallments: chosen.maxInstallments,
        deliveryLabel: method.name,
      },
      resolver,
    );
    return started.kind === "redirect"
      ? { status: "redirect", url: started.url }
      : { status: "post", url: started.url, fields: started.fields };
  } catch (error) {
    if (error instanceof PaymentStartFailed) {
      console.error(
        `[payments] ${chosen.code} did not start: ${error.message}`,
      );
      return {
        status: "error",
        message: fill(t.payFailed, { provider: providerNames[chosen.code] }),
      };
    }
    throw error;
  }
}
