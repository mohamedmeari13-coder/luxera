import { createHmac, timingSafeEqual } from "node:crypto";
import type { ProviderEnvironment } from "@/db/schema/_shared";
import { call, dig, scrub, text, type Fetcher } from "../http";
import {
  ProviderError,
  type PaymentAdapter,
  type StoredPayment,
  type Verdict,
  type WebhookOutcome,
} from "../types";

/*
 * Stripe Checkout (hosted page). Docs: https://docs.stripe.com/api/checkout/sessions and
 * https://docs.stripe.com/webhooks#verify-manually. Wallets (Apple Pay, Google Pay) appear on
 * Stripe's page when switched on in the Stripe dashboard.
 */

const API = "https://api.stripe.com/v1";
/** Stripe's own replay window for signed events. */
export const STRIPE_TOLERANCE_SECONDS = 300;

type Keys = { SECRET_KEY: string; WEBHOOK_SECRET: string };

/** Stripe's form encoding: nested keys as a[b][c]=value. */
export function formEncode(
  value: Record<string, unknown>,
  prefix = "",
  out = new URLSearchParams(),
): URLSearchParams {
  for (const [key, inner] of Object.entries(value)) {
    if (inner === undefined || inner === null) continue;
    const name = prefix ? `${prefix}[${key}]` : key;
    if (typeof inner === "object")
      formEncode(inner as Record<string, unknown>, name, out);
    else out.append(name, String(inner));
  }
  return out;
}

/** Checks a Stripe-Signature header: t=timestamp, v1=HMAC-SHA256(secret, "t.body") in hex. */
export function verifyStripeSignature(
  header: string | null,
  rawBody: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): "ok" | "bad_signature" | "too_old" {
  if (!header) return "bad_signature";
  let timestamp = "";
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const [key, value] = part.split("=", 2);
    if (key === "t") timestamp = value ?? "";
    if (key === "v1" && value) signatures.push(value);
  }
  if (!/^\d+$/.test(timestamp) || signatures.length === 0)
    return "bad_signature";
  const expected = createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`)
    .digest();
  const valid = signatures.some((signature) => {
    const given = Buffer.from(signature, "hex");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!valid) return "bad_signature";
  return Math.abs(nowSeconds - Number(timestamp)) > STRIPE_TOLERANCE_SECONDS
    ? "too_old"
    : "ok";
}

/** A Checkout Session as a verdict. */
export function sessionVerdict(session: unknown): Verdict {
  const status = text(dig(session, "status"));
  const paymentStatus = text(dig(session, "payment_status"));
  const currency = text(dig(session, "currency"))?.toUpperCase();
  const amount = dig(session, "amount_total");
  const intent = dig(session, "payment_intent");
  const intentId =
    typeof intent === "string" ? intent : text(dig(intent, "id"));
  const card = dig(intent, "latest_charge", "payment_method_details", "card");
  const verdict: Verdict = {
    status:
      status === "complete" && paymentStatus === "paid"
        ? "captured"
        : status === "expired"
          ? "cancelled"
          : "pending",
    reference: text(dig(session, "client_reference_id")),
    amountMinor: typeof amount === "number" ? amount : undefined,
    currency,
    providerData: intentId ? { paymentIntent: intentId } : undefined,
  };
  if (card) {
    verdict.method = "card";
    verdict.cardBrand = text(dig(card, "brand"));
    verdict.cardLast4 = text(dig(card, "last4"));
  }
  return verdict;
}

export function stripeAdapter(
  keys: Keys,
  mode: ProviderEnvironment,
  fetcher: Fetcher,
): PaymentAdapter {
  const request = (
    method: "GET" | "POST",
    path: string,
    body?: URLSearchParams,
    idempotencyKey?: string,
  ) =>
    call(fetcher, "Stripe", `${API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${keys.SECRET_KEY}`,
        ...(body && { "Content-Type": "application/x-www-form-urlencoded" }),
        ...(idempotencyKey && { "Idempotency-Key": idempotencyKey }),
        "Stripe-Version": "2024-06-20",
      },
      body: body?.toString(),
    });

  const failure = (json: unknown, fallback: string) =>
    text(dig(json, "error", "message")) ?? fallback;

  async function session(payment: StoredPayment): Promise<unknown> {
    if (!payment.providerPaymentId)
      throw new ProviderError("no Stripe session", false);
    const { ok, json } = await request(
      "GET",
      `/checkout/sessions/${encodeURIComponent(payment.providerPaymentId)}?expand[]=payment_intent.latest_charge`,
    );
    if (!ok)
      throw new ProviderError(failure(json, "Stripe lookup failed"), false);
    return json;
  }

  return {
    code: "stripe",

    async start(input) {
      const currency = input.currency.toLowerCase();
      const lineItems: Record<string, unknown>[] = input.order.items.map(
        (item) => ({
          quantity: item.quantity,
          price_data: {
            currency,
            unit_amount: item.unitMinor,
            product_data: { name: item.name.slice(0, 250) },
          },
        }),
      );
      if (input.order.deliveryMinor > 0)
        lineItems.push({
          quantity: 1,
          price_data: {
            currency,
            unit_amount: input.order.deliveryMinor,
            product_data: { name: input.order.deliveryLabel.slice(0, 250) },
          },
        });
      // Stripe charges the sum of the lines, so tax added on top of prices is a line of its own.
      if (input.order.addedTaxMinor > 0)
        lineItems.push({
          quantity: 1,
          price_data: {
            currency,
            unit_amount: input.order.addedTaxMinor,
            product_data: { name: input.order.taxLabel },
          },
        });
      const body = formEncode({
        mode: "payment",
        client_reference_id: input.paymentId,
        customer_email: input.order.email,
        success_url: input.urls.success,
        cancel_url: input.urls.cancel,
        locale: "auto",
        // Stripe's minimum is 30 minutes; the order holds its pieces a little longer.
        expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
        line_items: Object.fromEntries(lineItems.map((item, i) => [i, item])),
        metadata: { payment_id: input.paymentId, order: input.order.number },
        payment_intent_data: {
          metadata: { payment_id: input.paymentId, order: input.order.number },
        },
      });
      const { ok, json } = await request(
        "POST",
        "/checkout/sessions",
        body,
        input.idempotencyKey,
      );
      const id = text(dig(json, "id"));
      const url = text(dig(json, "url"));
      if (!ok || !id || !url?.startsWith("https://"))
        throw new ProviderError(
          failure(json, "Stripe did not create a checkout"),
          false,
        );
      return { kind: "redirect", url, providerPaymentId: id };
    },

    async lookup(payment) {
      return sessionVerdict(await session(payment));
    },

    async parseWebhook({ headers, rawBody }): Promise<WebhookOutcome> {
      const check = verifyStripeSignature(
        headers.get("stripe-signature"),
        rawBody,
        keys.WEBHOOK_SECRET,
      );
      if (check !== "ok")
        return { kind: "rejected", reason: `stripe ${check}`, status: 401 };
      let event: unknown;
      try {
        event = JSON.parse(rawBody);
      } catch {
        return {
          kind: "rejected",
          reason: "stripe body is not JSON",
          status: 400,
        };
      }
      const eventId = text(dig(event, "id"));
      const eventType = text(dig(event, "type"));
      if (!eventId || !eventType)
        return {
          kind: "rejected",
          reason: "stripe event without id",
          status: 400,
        };
      // A test event can never settle a live payment, or the other way round.
      if (dig(event, "livemode") !== (mode === "live"))
        return {
          kind: "rejected",
          reason: "stripe event from the other mode",
          status: 400,
        };
      const object = dig(event, "data", "object");
      const payload = scrub({
        id: eventId,
        type: eventType,
        object: {
          id: dig(object, "id"),
          status: dig(object, "status"),
          payment_status: dig(object, "payment_status"),
          amount_total: dig(object, "amount_total"),
          currency: dig(object, "currency"),
          client_reference_id: dig(object, "client_reference_id"),
        },
      }) as Record<string, unknown>;
      const handled: Record<string, Verdict["status"] | "from_session"> = {
        "checkout.session.completed": "from_session",
        "checkout.session.async_payment_succeeded": "captured",
        "checkout.session.async_payment_failed": "failed",
        "checkout.session.expired": "cancelled",
      };
      const action = handled[eventType];
      if (!action)
        return {
          kind: "ignored",
          eventId,
          eventType,
          signatureValid: true,
          payload,
        };
      const verdict = sessionVerdict(object);
      if (action !== "from_session") verdict.status = action;
      return {
        kind: "event",
        eventId,
        eventType,
        signatureValid: true,
        payload,
        paymentId: verdict.reference,
        providerPaymentId: text(dig(object, "id")),
        verdict,
      };
    },

    async cancel(payment) {
      if (!payment.providerPaymentId) return;
      await request(
        "POST",
        `/checkout/sessions/${encodeURIComponent(payment.providerPaymentId)}/expire`,
        new URLSearchParams(),
      );
    },

    async refund(payment, amountMinor, idempotencyKey) {
      let intent = payment.providerData.paymentIntent;
      if (!intent) {
        const verdict = sessionVerdict(await session(payment));
        intent = verdict.providerData?.paymentIntent ?? "";
      }
      if (!intent)
        return { status: "failed", message: "Stripe payment not found" };
      const { ok, json } = await request(
        "POST",
        "/refunds",
        formEncode({ payment_intent: intent, amount: amountMinor }),
        idempotencyKey,
      );
      const status = text(dig(json, "status"));
      if (!ok || !status || status === "failed" || status === "canceled")
        return {
          status: "failed",
          message: failure(json, "Stripe refused the refund"),
        };
      return {
        status: status === "succeeded" ? "succeeded" : "pending",
        providerRefundId: text(dig(json, "id")) ?? null,
      };
    },
  };
}
