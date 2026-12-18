import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { Fetcher } from "@/lib/payments/http";
import { cardcomAdapter } from "@/lib/payments/providers/cardcom";
import { growAdapter } from "@/lib/payments/providers/grow";
import { paypalAdapter } from "@/lib/payments/providers/paypal";
import { payplusAdapter } from "@/lib/payments/providers/payplus";
import { stripeAdapter } from "@/lib/payments/providers/stripe";
import { tranzilaAdapter } from "@/lib/payments/providers/tranzila";
import type { StartInput, StoredPayment } from "@/lib/payments/types";

/*
 * Each adapter against a recorded network: what it sends must match the provider's published API,
 * and what it reads back must come from the provider's documented answer. No real provider is called.
 */

type Sent = { url: string; init: RequestInit };

function network(
  answers: Array<[match: string, status: number, body: unknown]>,
) {
  const sent: Sent[] = [];
  const fetcher: Fetcher = async (url, init) => {
    sent.push({ url, init });
    const answer = answers.find(([match]) => url.includes(match));
    if (!answer) return new Response("not found", { status: 404 });
    return new Response(JSON.stringify(answer[2]), {
      status: answer[1],
      headers: { "Content-Type": "application/json" },
    });
  };
  return { fetcher, sent };
}

const input: StartInput = {
  paymentId: "11111111-2222-4333-8444-555555555555",
  idempotencyKey: "idem-key-123",
  amountMinor: 52990,
  currency: "ILS",
  locale: "he",
  maxInstallments: 3,
  order: {
    number: "LX-ABC234",
    email: "dana@example.com",
    phone: "+972501234567",
    customerName: "Dana Levi",
    items: [{ name: "Solitaire ring", quantity: 1, unitMinor: 49000 }],
    deliveryMinor: 3990,
    deliveryLabel: "Express",
    addedTaxMinor: 0,
    taxLabel: "מס",
    address: {
      line1: "Rothschild 1",
      city: "Tel Aviv",
      countryCode: "IL",
    },
  },
  urls: {
    success: "https://shop.test/he/checkout/return/x?k=t",
    cancel: "https://shop.test/he/checkout/return/x?k=t&result=cancel",
    failure: "https://shop.test/he/checkout/return/x?k=t&result=fail",
    webhook: "https://shop.test/api/payments/x/webhook?p=x&k=key",
    returnHandler: "https://shop.test/api/payments/x/return?p=x&k=key&l=he&t=t",
  },
};

const stored = (extra: Partial<StoredPayment> = {}): StoredPayment => ({
  id: input.paymentId,
  environment: "test",
  providerPaymentId: "prov-1",
  providerData: {},
  amountMinor: 52990,
  currency: "ILS",
  capturedMinor: 52990,
  createdAt: new Date(),
  ...extra,
});

describe("Stripe adapter", () => {
  const keys = { SECRET_KEY: "sk_test_x", WEBHOOK_SECRET: "whsec_x" };

  it("opens a hosted checkout with our reference, the exact lines and an idempotency key", async () => {
    const net = network([
      [
        "/v1/checkout/sessions",
        200,
        { id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" },
      ],
    ]);
    const started = await stripeAdapter(keys, "test", net.fetcher).start(input);
    expect(started).toMatchObject({
      kind: "redirect",
      providerPaymentId: "cs_test_1",
    });
    const { init } = net.sent[0]!;
    const headers = init.headers as Record<string, string>;
    expect(headers["Idempotency-Key"]).toBe("idem-key-123");
    const body = new URLSearchParams(String(init.body));
    expect(body.get("client_reference_id")).toBe(input.paymentId);
    expect(body.get("line_items[0][price_data][unit_amount]")).toBe("49000");
    expect(body.get("line_items[1][price_data][unit_amount]")).toBe("3990");
    expect(body.get("line_items[0][price_data][currency]")).toBe("ils");
    expect(body.get("line_items[2][price_data][unit_amount]")).toBeNull();
    expect(body.get("mode")).toBe("payment");
  });

  it("lists tax added on top of prices as its own line, so the lines add up to the charge", async () => {
    const net = network([
      [
        "/checkout/sessions",
        200,
        { id: "cs_test_2", url: "https://checkout.stripe.com/c/pay/cs_test_2" },
      ],
    ]);
    await stripeAdapter(keys, "test", net.fetcher).start({
      ...input,
      amountMinor: 57990,
      order: { ...input.order, addedTaxMinor: 5000, taxLabel: "Tax" },
    });
    const body = new URLSearchParams(String(net.sent[0]!.init.body));
    expect(body.get("line_items[2][price_data][unit_amount]")).toBe("5000");
    expect(body.get("line_items[2][price_data][product_data][name]")).toBe(
      "Tax",
    );
  });

  it("refuses an event signed for the other mode", async () => {
    const event = JSON.stringify({
      id: "evt_1",
      type: "checkout.session.completed",
      livemode: true,
      data: { object: {} },
    });
    const t = Math.floor(Date.now() / 1000);
    const sig = createHmac("sha256", keys.WEBHOOK_SECRET)
      .update(`${t}.${event}`)
      .digest("hex");
    const outcome = await stripeAdapter(
      keys,
      "test",
      network([]).fetcher,
    ).parseWebhook({
      headers: new Headers({ "stripe-signature": `t=${t},v1=${sig}` }),
      rawBody: event,
      query: new URLSearchParams(),
    });
    expect(outcome.kind).toBe("rejected");
  });
});

describe("PayPal adapter", () => {
  const keys = { CLIENT_ID: "cid", CLIENT_SECRET: "csec", WEBHOOK_ID: "wh" };
  const headers = new Headers({
    "paypal-auth-algo": "SHA256withRSA",
    "paypal-cert-url": "https://api.sandbox.paypal.com/cert",
    "paypal-transmission-id": "tid",
    "paypal-transmission-sig": "sig",
    "paypal-transmission-time": "2026-12-11T10:00:00Z",
  });
  const event = JSON.stringify({
    id: "WH-1",
    event_type: "PAYMENT.CAPTURE.COMPLETED",
    resource: {},
  });

  it("asks PayPal to verify each message and refuses what PayPal does not confirm", async () => {
    const net = network([
      ["/v1/oauth2/token", 200, { access_token: "A", expires_in: 3000 }],
      ["/verify-webhook-signature", 200, { verification_status: "FAILURE" }],
    ]);
    const outcome = await paypalAdapter(keys, "test", net.fetcher).parseWebhook(
      {
        headers,
        rawBody: event,
        query: new URLSearchParams(),
      },
    );
    expect(outcome.kind).toBe("rejected");
    expect(
      net.sent.some((s) =>
        s.url.startsWith("https://api-m.sandbox.paypal.com/"),
      ),
    ).toBe(true);
  });

  it("refuses messages without PayPal's headers before calling anyone", async () => {
    const net = network([]);
    const outcome = await paypalAdapter(keys, "test", net.fetcher).parseWebhook(
      {
        headers: new Headers(),
        rawBody: event,
        query: new URLSearchParams(),
      },
    );
    expect(outcome).toMatchObject({ kind: "rejected", status: 401 });
    expect(net.sent).toHaveLength(0);
  });
});

describe("PayPlus adapter", () => {
  const keys = { API_KEY: "k", SECRET_KEY: "s", PAYMENT_PAGE_UID: "page-uid" };

  it("creates a payment link with the amount in shekels and our reference", async () => {
    const net = network([
      [
        "/PaymentPages/generateLink",
        200,
        {
          results: { status: "success" },
          data: {
            payment_page_link: "https://payments.payplus.co.il/x",
            page_request_uid: "req-1",
          },
        },
      ],
    ]);
    const started = await payplusAdapter(keys, "test", net.fetcher).start(
      input,
    );
    expect(started).toMatchObject({
      kind: "redirect",
      providerPaymentId: "req-1",
    });
    expect(net.sent[0]!.url).toContain("restapidev.payplus.co.il");
    const body = JSON.parse(String(net.sent[0]!.init.body)) as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({
      payment_page_uid: "page-uid",
      amount: 529.9,
      currency_code: "ILS",
      more_info: input.paymentId,
    });
  });
});

describe("Cardcom adapter", () => {
  const keys = { TERMINAL_NUMBER: "1000", API_NAME: "name" };

  it("opens a Low Profile page for exactly the order total", async () => {
    const net = network([
      [
        "/LowProfile/Create",
        200,
        {
          ResponseCode: 0,
          LowProfileId: "lp-1",
          Url: "https://secure.cardcom.solutions/x",
        },
      ],
    ]);
    const started = await cardcomAdapter(keys, net.fetcher).start(input);
    expect(started).toMatchObject({
      kind: "redirect",
      providerPaymentId: "lp-1",
    });
    const body = JSON.parse(String(net.sent[0]!.init.body)) as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({
      TerminalNumber: 1000,
      Amount: 529.9,
      ReturnValue: input.paymentId,
      ISOCoinId: 1,
      WebHookUrl: input.urls.webhook,
    });
  });

  it("without the API password, refunds are left to Cardcom's back office", async () => {
    const result = await cardcomAdapter(keys, network([]).fetcher).refund(
      stored(),
      1000,
      "k",
    );
    expect(result.status).toBe("manual");
  });
});

describe("Tranzila adapter", () => {
  const keys = {
    TERMINAL_NAME: "luxtest",
    APP_KEY: "app",
    SECRET: "secret",
    HANDSHAKE: "true",
  };

  it("posts to its hosted page with a handshake token that fixes the amount", async () => {
    const net = network([
      ["/v2/handshake/create", 200, { error_code: 0, thtk: "tok-1" }],
    ]);
    const started = await tranzilaAdapter(keys, net.fetcher).start(input);
    expect(started.kind).toBe("post");
    if (started.kind !== "post") return;
    expect(started.url).toBe(
      "https://directng.tranzila.com/luxtest/iframenew.php",
    );
    expect(started.fields).toMatchObject({
      sum: "529.90",
      currency: "1",
      thtk: "tok-1",
      lang: "il",
      maxpay: "3",
    });
    expect(JSON.parse(String(net.sent[0]!.init.body))).toEqual({
      terminal_name: "luxtest",
      sum: 529.9,
    });
  });

  it("judges a payment on Tranzila's own report, not on the notification", async () => {
    const net = network([
      [
        "/v1/transaction",
        200,
        {
          transactions: [
            {
              index: 77,
              amount: "529.90",
              currency: "1",
              processor_response_code: "000",
            },
          ],
        },
      ],
    ]);
    const verdict = await tranzilaAdapter(keys, net.fetcher).lookup(
      stored({ providerPaymentId: null }),
      { index: "77" },
    );
    expect(verdict).toMatchObject({
      status: "captured",
      amountMinor: 52990,
      currency: "ILS",
      providerPaymentId: "77",
    });
    expect(
      (net.sent[0]!.init.headers as Record<string, string>)[
        "X-tranzila-api-app-key"
      ],
    ).toBe("app");
  });

  it("refunds are made in Tranzila's back office", async () => {
    expect(
      (
        await tranzilaAdapter(keys, network([]).fetcher).refund(
          stored(),
          1,
          "k",
        )
      ).status,
    ).toBe("manual");
  });
});

describe("Grow adapter", () => {
  const keys = { USER_ID: "u1", PAGE_CODE: "pc1" };

  it("creates a payment process in shekels with the customer's Israeli mobile", async () => {
    const net = network([
      [
        "/createPaymentProcess",
        200,
        {
          status: 1,
          data: {
            processId: "123",
            processToken: "tok",
            url: "https://sandbox.meshulam.co.il/s/abc",
          },
        },
      ],
    ]);
    const started = await growAdapter(keys, "test", net.fetcher).start(input);
    expect(started).toMatchObject({
      kind: "redirect",
      providerPaymentId: "123",
      providerData: { processToken: "tok" },
    });
    const form = net.sent[0]!.init.body as FormData;
    expect(form.get("sum")).toBe("529.90");
    expect(form.get("pageField[phone]")).toBe("0501234567");
    expect(form.get("cField1")).toBe(input.paymentId.replace(/-/g, ""));
  });

  it("is never started for other currencies", async () => {
    await expect(
      growAdapter(keys, "test", network([]).fetcher).start({
        ...input,
        currency: "EUR",
      }),
    ).rejects.toThrow();
  });

  it("confirms only a transaction Grow reports as paid", async () => {
    const net = network([
      [
        "/getPaymentProcessInfo",
        200,
        {
          status: 1,
          data: {
            transactions: [
              {
                statusCode: "2",
                sum: "529.90",
                transactionId: "9",
                transactionToken: "tt",
                cardSuffix: "4580",
              },
            ],
          },
        },
      ],
    ]);
    const verdict = await growAdapter(keys, "test", net.fetcher).lookup(
      stored({
        providerPaymentId: "123",
        providerData: { processToken: "tok" },
      }),
    );
    expect(verdict).toMatchObject({
      status: "captured",
      amountMinor: 52990,
      currency: "ILS",
      cardLast4: "4580",
    });
  });
});
