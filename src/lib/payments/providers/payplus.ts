import { createHmac, timingSafeEqual } from "node:crypto";
import type { ProviderEnvironment } from "@/db/schema/_shared";
import { isCurrencyCode } from "@/lib/money/currencies";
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
  type Verdict,
  type WebhookOutcome,
} from "../types";

/*
 * PayPlus payment pages. Docs (read 2026-12-11): https://docs.payplus.co.il/en/payplus/latest/
 * post-paymentpages-generatelink, post-paymentpages-ipn, get-yourdomain-yourendpoint (the
 * callback), validate-requests-received-from-payplus (the "hash" header) and
 * post-transactions-refundbytransactionuid. Authentication is the api-key and secret-key headers.
 */

const API: Record<ProviderEnvironment, string> = {
  test: "https://restapidev.payplus.co.il/api/v1.0",
  live: "https://restapi.payplus.co.il/api/v1.0",
};

type Keys = { API_KEY: string; SECRET_KEY: string; PAYMENT_PAGE_UID: string };

/**
 * PayPlus signs its callbacks: header "hash" = base64 HMAC-SHA256 of the JSON body keyed with the
 * secret key, and user-agent "PayPlus". Their sample signs JSON.stringify(parsed body), which is the
 * raw body when PayPlus sends compact JSON; both forms are accepted, nothing else.
 */
export function verifyPayPlusHash(
  headers: Headers,
  rawBody: string,
  secretKey: string,
): boolean {
  if (headers.get("user-agent") !== "PayPlus") return false;
  const given = headers.get("hash");
  if (!given) return false;
  const candidates = [rawBody];
  try {
    candidates.push(JSON.stringify(JSON.parse(rawBody)));
  } catch {
    return false;
  }
  const givenBytes = Buffer.from(given, "base64");
  return candidates.some((message) => {
    const expected = createHmac("sha256", secretKey).update(message).digest();
    return (
      expected.length === givenBytes.length &&
      timingSafeEqual(expected, givenBytes)
    );
  });
}

/** A PayPlus transaction object (callback or IPN reply) as a verdict. */
export function transactionVerdict(
  transaction: unknown,
  card?: unknown,
): Verdict {
  const code = text(dig(transaction, "status_code"));
  const currency = text(dig(transaction, "currency"))?.toUpperCase();
  const verdict: Verdict = {
    status: code === "000" ? "captured" : code ? "failed" : "pending",
    reference: text(dig(transaction, "more_info")),
    currency,
    method: "card",
  };
  if (currency && isCurrencyCode(currency))
    verdict.amountMinor =
      toMinor(dig(transaction, "amount"), currency) ?? undefined;
  const uid = text(dig(transaction, "uid"));
  if (uid) verdict.providerData = { transactionUid: uid };
  const installments = Number(
    dig(transaction, "payments", "number_of_payments"),
  );
  if (Number.isInteger(installments) && installments >= 1)
    verdict.installments = installments;
  const last4 = text(dig(card, "four_digits"));
  if (last4 && /^\d{4}$/.test(last4)) verdict.cardLast4 = last4;
  if (code && code !== "000") verdict.failureCode = code;
  return verdict;
}

/** Every object carrying a status_code in a PayPlus reply, wherever PayPlus nested it. */
function findTransactions(
  value: unknown,
  found: unknown[] = [],
  depth = 0,
): unknown[] {
  if (!value || typeof value !== "object" || depth > 6) return found;
  if (Array.isArray(value)) {
    for (const item of value) findTransactions(item, found, depth + 1);
    return found;
  }
  if ((value as Record<string, unknown>).status_code !== undefined)
    found.push(value);
  for (const inner of Object.values(value))
    findTransactions(inner, found, depth + 1);
  return found;
}

export function payplusAdapter(
  keys: Keys,
  mode: ProviderEnvironment,
  fetcher: Fetcher,
): PaymentAdapter {
  const request = (path: string, body: unknown) =>
    call(fetcher, "PayPlus", `${API[mode]}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-key": keys.API_KEY,
        "secret-key": keys.SECRET_KEY,
      },
      body: JSON.stringify(body),
    });
  const succeeded = (json: unknown) =>
    text(dig(json, "results", "status")) === "success";
  const problem = (json: unknown, fallback: string) =>
    text(dig(json, "results", "description")) ?? fallback;

  return {
    code: "payplus",

    async start(input) {
      const amount = (minor: number) =>
        Number(toDecimal(minor, input.currency));
      const items = input.order.items.map((item) => ({
        name: item.name.slice(0, 120),
        quantity: item.quantity,
        price: amount(item.unitMinor),
      }));
      if (input.order.deliveryMinor > 0)
        items.push({
          name: input.order.deliveryLabel.slice(0, 120),
          quantity: 1,
          price: amount(input.order.deliveryMinor),
          shipping: true,
        } as (typeof items)[number]);
      if (input.order.addedTaxMinor > 0)
        items.push({
          name: input.order.taxLabel,
          quantity: 1,
          price: amount(input.order.addedTaxMinor),
        });
      const body: Record<string, unknown> = {
        payment_page_uid: keys.PAYMENT_PAGE_UID,
        charge_method: 1, // Charge (J4)
        amount: amount(input.amountMinor),
        currency_code: input.currency,
        language_code: input.locale,
        sendEmailApproval: false,
        sendEmailFailure: false,
        send_failure_callback: true,
        expiry_datetime: "30",
        refURL_success: input.urls.success,
        refURL_failure: input.urls.failure,
        refURL_cancel: input.urls.cancel,
        refURL_callback: input.urls.webhook,
        more_info: input.paymentId,
        more_info_1: input.order.number,
        customer: {
          customer_name: input.order.customerName,
          email: input.order.email,
          ...(input.order.phone && { phone: input.order.phone }),
        },
        items,
      };
      // Installments follow the payment page's own settings in the PayPlus dashboard.
      const { ok, json } = await request("/PaymentPages/generateLink", body);
      const url = text(dig(json, "data", "payment_page_link"));
      const requestUid = text(dig(json, "data", "page_request_uid"));
      if (
        !ok ||
        !succeeded(json) ||
        !url?.startsWith("https://") ||
        !requestUid
      )
        throw new ProviderError(
          problem(json, "PayPlus did not create a payment link"),
          false,
        );
      return { kind: "redirect", url, providerPaymentId: requestUid };
    },

    async lookup(payment, hint) {
      const requestUid = payment.providerPaymentId;
      if (!requestUid && !hint?.transactionUid)
        throw new ProviderError("no PayPlus payment request", false);
      const { ok, json } = await request("/PaymentPages/ipn", {
        ...(requestUid ? { payment_request_uid: requestUid } : {}),
        ...(hint?.transactionUid
          ? { transaction_uid: hint.transactionUid }
          : {}),
      });
      if (!ok)
        throw new ProviderError(problem(json, "PayPlus lookup failed"), false);
      const found = findTransactions(json).filter((transaction) => {
        const own = text(dig(transaction, "payment_request_uid"));
        return !own || !requestUid || own === requestUid;
      });
      const approved = found.find((t) => text(dig(t, "status_code")) === "000");
      if (approved)
        return transactionVerdict(
          approved,
          dig(json, "data", "card_information"),
        );
      if (found.length > 0) return transactionVerdict(found[0]);
      return { status: "pending" };
    },

    async parseWebhook({ headers, rawBody }): Promise<WebhookOutcome> {
      if (!verifyPayPlusHash(headers, rawBody, keys.SECRET_KEY))
        return {
          kind: "rejected",
          reason: "payplus hash not valid",
          status: 401,
        };
      const body = JSON.parse(rawBody) as unknown;
      const transaction = dig(body, "transaction");
      const uid = text(dig(transaction, "uid"));
      const code = text(dig(transaction, "status_code"));
      if (!uid || !code)
        return {
          kind: "rejected",
          reason: "payplus callback without transaction",
          status: 400,
        };
      const verdict = transactionVerdict(
        transaction,
        dig(body, "data", "card_information"),
      );
      return {
        kind: "event",
        eventId: `${uid}:${code}`,
        eventType: text(dig(body, "transaction_type")) ?? "transaction",
        signatureValid: true,
        payload: scrub({
          transaction_type: dig(body, "transaction_type"),
          transaction: {
            uid,
            payment_request_uid: dig(transaction, "payment_request_uid"),
            status_code: code,
            amount: dig(transaction, "amount"),
            currency: dig(transaction, "currency"),
            more_info: dig(transaction, "more_info"),
          },
        }) as Record<string, unknown>,
        paymentId: verdict.reference,
        providerPaymentId: text(dig(transaction, "payment_request_uid")),
        verdict,
      };
    },

    async refund(payment, amountMinor) {
      const uid = payment.providerData.transactionUid;
      if (!uid)
        return { status: "failed", message: "PayPlus transaction not found" };
      const { ok, json } = await request(
        "/Transactions/RefundByTransactionUID",
        {
          transaction_uid: uid,
          amount: Number(toDecimal(amountMinor, payment.currency)),
        },
      );
      if (!ok || !succeeded(json))
        return {
          status: "failed",
          message: problem(json, "PayPlus refused the refund"),
        };
      return {
        status: "succeeded",
        providerRefundId: text(dig(json, "data", "transaction", "uid")) ?? null,
      };
    },
  };
}
