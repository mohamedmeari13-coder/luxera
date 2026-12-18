import type { ProviderEnvironment } from "@/db/schema/_shared";
import { isCurrencyCode, type CurrencyCode } from "@/lib/money/currencies";
import {
  call,
  dig,
  scrub,
  text,
  toDecimal,
  toMinor,
  type Fetcher,
} from "../http";
import {
  ProviderError,
  type PaymentAdapter,
  type StoredPayment,
  type Verdict,
  type WebhookOutcome,
} from "../types";

/*
 * PayPal Orders v2. Docs: https://developer.paypal.com/docs/api/orders/v2/ and
 * https://developer.paypal.com/api/rest/webhooks/rest/#link-verifywebhooksignature. The customer
 * approves on PayPal's page; the money is only taken when this server calls "capture", and the
 * capture's answer (amount, currency, our reference) is what marks the payment captured.
 */

const API: Record<ProviderEnvironment, string> = {
  test: "https://api-m.sandbox.paypal.com",
  live: "https://api-m.paypal.com",
};

type Keys = { CLIENT_ID: string; CLIENT_SECRET: string; WEBHOOK_ID: string };

const tokens = new Map<string, { value: string; expires: number }>();

/** The capture inside an order (or a capture resource itself) as a verdict. */
export function captureVerdict(order: unknown): Verdict {
  const unit = dig(order, "purchase_units", 0);
  const capture = dig(unit, "payments", "captures", 0) ?? null;
  const orderStatus = text(dig(order, "status"));
  const source = capture ?? order;
  const currency = text(dig(source, "amount", "currency_code"));
  const value = dig(source, "amount", "value");
  const captureStatus = text(dig(capture, "status"));
  const verdict: Verdict = {
    status:
      captureStatus === "COMPLETED"
        ? "captured"
        : captureStatus === "DECLINED" || captureStatus === "FAILED"
          ? "failed"
          : captureStatus === "PENDING"
            ? "pending"
            : orderStatus === "APPROVED"
              ? "approved"
              : orderStatus === "VOIDED"
                ? "cancelled"
                : "pending",
    reference: text(dig(capture, "custom_id")) ?? text(dig(unit, "custom_id")),
    currency,
    method: "paypal",
  };
  if (currency && isCurrencyCode(currency)) {
    verdict.amountMinor =
      toMinor(value ?? dig(unit, "amount", "value"), currency) ?? undefined;
  }
  const captureId = text(dig(capture, "id"));
  if (captureId) verdict.providerData = { captureId };
  if (captureStatus === "DECLINED" || captureStatus === "FAILED")
    verdict.failureCode =
      text(dig(capture, "status_details", "reason")) ?? "declined";
  return verdict;
}

export function paypalAdapter(
  keys: Keys,
  mode: ProviderEnvironment,
  fetcher: Fetcher,
): PaymentAdapter {
  const base = API[mode];

  async function accessToken(): Promise<string> {
    const cacheKey = `${mode}:${keys.CLIENT_ID}`;
    const cached = tokens.get(cacheKey);
    if (cached && cached.expires > Date.now()) return cached.value;
    const { ok, json } = await call(
      fetcher,
      "PayPal",
      `${base}/v1/oauth2/token`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${keys.CLIENT_ID}:${keys.CLIENT_SECRET}`).toString("base64")}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: "grant_type=client_credentials",
      },
    );
    const value = text(dig(json, "access_token"));
    const seconds = Number(dig(json, "expires_in")) || 300;
    if (!ok || !value)
      throw new ProviderError("PayPal refused the credentials", false);
    tokens.set(cacheKey, {
      value,
      expires: Date.now() + (seconds - 60) * 1000,
    });
    return value;
  }

  async function request(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
    requestId?: string,
  ) {
    return call(fetcher, "PayPal", `${base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${await accessToken()}`,
        "Content-Type": "application/json",
        ...(requestId && { "PayPal-Request-Id": requestId }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  const problem = (json: unknown, fallback: string) =>
    text(dig(json, "details", 0, "description")) ??
    text(dig(json, "message")) ??
    fallback;

  async function getOrder(payment: StoredPayment): Promise<unknown> {
    if (!payment.providerPaymentId)
      throw new ProviderError("no PayPal order", false);
    const { ok, json } = await request(
      "GET",
      `/v2/checkout/orders/${encodeURIComponent(payment.providerPaymentId)}`,
    );
    if (!ok)
      throw new ProviderError(problem(json, "PayPal lookup failed"), false);
    return json;
  }

  return {
    code: "paypal",

    async start(input) {
      const value = (minor: number) => toDecimal(minor, input.currency);
      const itemTotal = input.order.items.reduce(
        (sum, item) => sum + item.unitMinor * item.quantity,
        0,
      );
      const address = input.order.address;
      const body = {
        intent: "CAPTURE",
        purchase_units: [
          {
            reference_id: input.paymentId,
            custom_id: input.paymentId,
            invoice_id: `${input.order.number}-${input.idempotencyKey.slice(0, 8)}`,
            description: `Order ${input.order.number}`,
            amount: {
              currency_code: input.currency,
              value: value(input.amountMinor),
              breakdown: {
                item_total: {
                  currency_code: input.currency,
                  value: value(itemTotal),
                },
                shipping: {
                  currency_code: input.currency,
                  value: value(input.order.deliveryMinor),
                },
                ...(input.order.addedTaxMinor > 0 && {
                  tax_total: {
                    currency_code: input.currency,
                    value: value(input.order.addedTaxMinor),
                  },
                }),
              },
            },
            items: input.order.items.map((item) => ({
              name: item.name.slice(0, 127),
              quantity: String(item.quantity),
              unit_amount: {
                currency_code: input.currency,
                value: value(item.unitMinor),
              },
            })),
            ...(address && {
              shipping: {
                name: { full_name: input.order.customerName.slice(0, 300) },
                address: {
                  address_line_1: address.line1,
                  ...(address.line2 && { address_line_2: address.line2 }),
                  admin_area_2: address.city,
                  ...(address.region && { admin_area_1: address.region }),
                  ...(address.postalCode && {
                    postal_code: address.postalCode,
                  }),
                  country_code: address.countryCode,
                },
              },
            }),
          },
        ],
        payment_source: {
          paypal: {
            experience_context: {
              return_url: input.urls.success,
              cancel_url: input.urls.cancel,
              user_action: "PAY_NOW",
              shipping_preference: address
                ? "SET_PROVIDED_ADDRESS"
                : "NO_SHIPPING",
              // PayPal picks the language itself when none is sent (Arabic is left to it).
              ...(input.locale !== "ar" && {
                locale: input.locale === "he" ? "he-IL" : "en-US",
              }),
            },
          },
        },
      };
      const { ok, json } = await request(
        "POST",
        "/v2/checkout/orders",
        body,
        input.idempotencyKey,
      );
      const id = text(dig(json, "id"));
      const links = dig(json, "links");
      const approve = Array.isArray(links)
        ? links.find((link) =>
            ["payer-action", "approve"].includes(String(dig(link, "rel"))),
          )
        : undefined;
      const url = text(dig(approve, "href"));
      if (!ok || !id || !url?.startsWith("https://"))
        throw new ProviderError(
          problem(json, "PayPal did not create an order"),
          false,
        );
      return { kind: "redirect", url, providerPaymentId: id };
    },

    async lookup(payment) {
      return captureVerdict(await getOrder(payment));
    },

    async capture(payment) {
      if (!payment.providerPaymentId)
        throw new ProviderError("no PayPal order", false);
      const { ok, status, json } = await request(
        "POST",
        `/v2/checkout/orders/${encodeURIComponent(payment.providerPaymentId)}/capture`,
        {},
        `capture-${payment.id}`,
      );
      if (ok) return captureVerdict(json);
      // Captured already (another tab, or the webhook got there first): read the order instead.
      if (status === 422) return captureVerdict(await getOrder(payment));
      throw new ProviderError(problem(json, "PayPal capture failed"), false);
    },

    async parseWebhook({ headers, rawBody }): Promise<WebhookOutcome> {
      let event: unknown;
      try {
        event = JSON.parse(rawBody);
      } catch {
        return {
          kind: "rejected",
          reason: "paypal body is not JSON",
          status: 400,
        };
      }
      const needed = [
        "paypal-auth-algo",
        "paypal-cert-url",
        "paypal-transmission-id",
        "paypal-transmission-sig",
        "paypal-transmission-time",
      ];
      if (needed.some((name) => !headers.get(name)))
        return {
          kind: "rejected",
          reason: "paypal headers missing",
          status: 401,
        };
      // PayPal checks its own signature for us: a forged or replayed message is refused there.
      const { ok, json } = await request(
        "POST",
        "/v1/notifications/verify-webhook-signature",
        {
          auth_algo: headers.get("paypal-auth-algo"),
          cert_url: headers.get("paypal-cert-url"),
          transmission_id: headers.get("paypal-transmission-id"),
          transmission_sig: headers.get("paypal-transmission-sig"),
          transmission_time: headers.get("paypal-transmission-time"),
          webhook_id: keys.WEBHOOK_ID,
          webhook_event: event,
        },
      );
      if (!ok || text(dig(json, "verification_status")) !== "SUCCESS")
        return {
          kind: "rejected",
          reason: "paypal signature not verified",
          status: 401,
        };
      const eventId = text(dig(event, "id"));
      const eventType = text(dig(event, "event_type"));
      if (!eventId || !eventType)
        return {
          kind: "rejected",
          reason: "paypal event without id",
          status: 400,
        };
      const resource = dig(event, "resource");
      const payload = scrub({
        id: eventId,
        event_type: eventType,
        resource: {
          id: dig(resource, "id"),
          status: dig(resource, "status"),
          amount: dig(resource, "amount"),
          custom_id: dig(resource, "custom_id"),
        },
      }) as Record<string, unknown>;
      const orderId =
        text(dig(resource, "supplementary_data", "related_ids", "order_id")) ??
        (eventType.startsWith("CHECKOUT.ORDER.")
          ? text(dig(resource, "id"))
          : undefined);
      if (eventType === "CHECKOUT.ORDER.APPROVED")
        return {
          kind: "event",
          eventId,
          eventType,
          signatureValid: true,
          payload,
          providerPaymentId: orderId,
          verdict: { ...captureVerdict(resource), status: "approved" },
        };
      const statuses: Record<string, Verdict["status"]> = {
        "PAYMENT.CAPTURE.COMPLETED": "captured",
        "PAYMENT.CAPTURE.DENIED": "failed",
        "PAYMENT.CAPTURE.DECLINED": "failed",
        "PAYMENT.CAPTURE.PENDING": "pending",
      };
      const status = statuses[eventType];
      if (!status)
        return {
          kind: "ignored",
          eventId,
          eventType,
          signatureValid: true,
          payload,
        };
      const currency = text(dig(resource, "amount", "currency_code"));
      const verdict: Verdict = {
        status,
        reference: text(dig(resource, "custom_id")),
        currency,
        method: "paypal",
        providerData: { captureId: text(dig(resource, "id")) ?? "" },
      };
      if (currency && isCurrencyCode(currency))
        verdict.amountMinor =
          toMinor(dig(resource, "amount", "value"), currency as CurrencyCode) ??
          undefined;
      return {
        kind: "event",
        eventId,
        eventType,
        signatureValid: true,
        payload,
        paymentId: verdict.reference,
        providerPaymentId: orderId,
        verdict,
      };
    },

    async refund(payment, amountMinor, idempotencyKey) {
      const captureId = payment.providerData.captureId;
      if (!captureId)
        return { status: "failed", message: "PayPal capture not found" };
      const { ok, json } = await request(
        "POST",
        `/v2/payments/captures/${encodeURIComponent(captureId)}/refund`,
        {
          amount: {
            currency_code: payment.currency,
            value: toDecimal(amountMinor, payment.currency),
          },
        },
        idempotencyKey,
      );
      const status = text(dig(json, "status"));
      if (!ok || !status || status === "FAILED" || status === "CANCELLED")
        return {
          status: "failed",
          message: problem(json, "PayPal refused the refund"),
        };
      return {
        status: status === "COMPLETED" ? "succeeded" : "pending",
        providerRefundId: text(dig(json, "id")) ?? null,
      };
    },
  };
}
