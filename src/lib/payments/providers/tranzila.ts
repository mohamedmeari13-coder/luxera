import { createHmac, randomBytes } from "node:crypto";
import type { CurrencyCode } from "@/lib/money/currencies";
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
 * Tranzila hosted page (DirectNG iframe page). Docs read 2026-12-11 at https://docs.tranzila.com/:
 * payments-and-billing/iframe-integration-directng, handshake-v2, authentication,
 * transaction-response-codes and reports/tranzila-transaction-reports-api.
 *
 * Tranzila's notify message is not signed. It only tells this store which transaction index to
 * ask about; the payment is judged on Tranzila's answer from the reports API, which is
 * authenticated with the store's app key and secret. With the optional handshake (TRANZILA_*_HANDSHAKE
 * =true, which must also be switched on in the terminal), Tranzila itself refuses a changed amount.
 */

const PAGE = "https://directng.tranzila.com";
const API_V2 = "https://api.tranzila.com/v2";
const REPORTS = "https://report.tranzila.com/v1";

type Keys = {
  TERMINAL_NAME: string;
  APP_KEY: string;
  SECRET: string;
  HANDSHAKE?: string;
};

/** Tranzila's currency numbers. */
export const tranzilaCurrency: Record<CurrencyCode, string> = {
  ILS: "1",
  USD: "2",
  EUR: "978",
  GBP: "826",
};
const currencyByNumber = new Map(
  Object.entries(tranzilaCurrency).map(([code, number]) => [
    number,
    code as CurrencyCode,
  ]),
);

/**
 * API v2 headers. Per the docs' sample: access token = HMAC-SHA256 with key secret + time + nonce
 * over the app key, as lowercase hex; the nonce is 40 random bytes in hex.
 */
export function tranzilaHeaders(
  appKey: string,
  secret: string,
  now = Math.floor(Date.now() / 1000),
  nonce = randomBytes(40).toString("hex"),
): Record<string, string> {
  const time = String(now);
  return {
    "Content-Type": "application/json",
    "X-tranzila-api-app-key": appKey,
    "X-tranzila-api-request-time": time,
    "X-tranzila-api-nonce": nonce,
    "X-tranzila-api-access-token": createHmac("sha256", secret + time + nonce)
      .update(appKey)
      .digest("hex"),
  };
}

/** A transaction from the reports API as a verdict. */
export function reportVerdict(transaction: unknown): Verdict {
  const code = text(dig(transaction, "processor_response_code"));
  const currency = currencyByNumber.get(
    text(dig(transaction, "currency")) ?? "",
  );
  const index = text(dig(transaction, "index"));
  const verdict: Verdict = {
    status: code === "000" ? "captured" : code ? "failed" : "pending",
    currency,
    method:
      text(dig(transaction, "txn_payment_method")) === "CC"
        ? "card"
        : undefined,
    providerPaymentId: index,
  };
  if (currency)
    verdict.amountMinor =
      toMinor(dig(transaction, "amount"), currency) ?? undefined;
  const authorization = text(dig(transaction, "authorization_number"));
  if (index)
    verdict.providerData = { index, ...(authorization && { authorization }) };
  const installments = Number(dig(transaction, "number_of_payments"));
  if (Number.isInteger(installments) && installments >= 1)
    verdict.installments = installments;
  if (code && code !== "000") verdict.failureCode = code;
  return verdict;
}

/** Reads Tranzila's result fields from a form post, a JSON body or the address. */
export function tranzilaFields(
  rawBody: string,
  query: URLSearchParams,
): URLSearchParams {
  const fields = new URLSearchParams(query);
  const body = rawBody.trim();
  if (body.startsWith("{")) {
    try {
      for (const [key, value] of Object.entries(
        JSON.parse(body) as Record<string, unknown>,
      ))
        if (typeof value === "string" || typeof value === "number")
          fields.set(key, String(value));
    } catch {
      // not JSON after all: nothing more to read
    }
  } else if (body) {
    for (const [key, value] of new URLSearchParams(body))
      fields.set(key, value);
  }
  return fields;
}

export function tranzilaAdapter(keys: Keys, fetcher: Fetcher): PaymentAdapter {
  const signed = (url: string, body: unknown) =>
    call(fetcher, "Tranzila", url, {
      method: "POST",
      headers: tranzilaHeaders(keys.APP_KEY, keys.SECRET),
      body: JSON.stringify(body),
    });

  return {
    code: "tranzila",

    async start(input) {
      const sum = toDecimal(input.amountMinor, input.currency);
      const fields: Record<string, string> = {
        sum,
        currency: tranzilaCurrency[input.currency],
        tranmode: "A",
        cred_type: "1",
        contact: input.order.customerName.slice(0, 50),
        email: input.order.email,
        ...(input.order.phone && { phone: input.order.phone }),
        pdesc: `Order ${input.order.number}`,
        success_url_address: input.urls.returnHandler,
        fail_url_address: `${input.urls.returnHandler}&result=fail`,
        notify_url_address: input.urls.webhook,
        lx_payment: input.paymentId,
        ...(input.locale === "he" && { lang: "il" }),
        ...(input.locale === "ar" && { lang: "ar" }),
      };
      if (input.currency === "ILS" && input.maxInstallments > 1)
        fields.maxpay = String(Math.min(36, input.maxInstallments));
      if (keys.HANDSHAKE === "true") {
        const { ok, json } = await signed(`${API_V2}/handshake/create`, {
          terminal_name: keys.TERMINAL_NAME,
          sum: Number(sum),
        });
        const thtk = text(dig(json, "thtk"));
        if (!ok || Number(dig(json, "error_code")) !== 0 || !thtk)
          throw new ProviderError(
            text(dig(json, "message")) ?? "Tranzila refused the handshake",
            false,
          );
        fields.thtk = thtk;
      }
      return {
        kind: "post",
        url: `${PAGE}/${encodeURIComponent(keys.TERMINAL_NAME)}/iframenew.php`,
        fields,
        providerPaymentId: null,
      };
    },

    async lookup(payment, hint) {
      const index = hint?.index ?? payment.providerPaymentId;
      if (!index || !/^\d{1,12}$/.test(index)) return { status: "pending" };
      const { ok, json } = await signed(`${REPORTS}/transaction`, {
        terminal_name: keys.TERMINAL_NAME,
        transaction_index: Number(index),
      });
      if (!ok)
        throw new ProviderError(
          text(dig(json, "message")) ?? "Tranzila lookup failed",
          false,
        );
      const transaction = dig(json, "transactions", 0);
      if (!transaction) return { status: "pending" };
      // An index from before this payment started cannot be its payment.
      const day = text(dig(transaction, "transaction_date"));
      if (
        day &&
        new Date(`${day}T23:59:59Z`).getTime() <
          payment.createdAt.getTime() - 86_400_000
      )
        return { status: "failed", failureCode: "stale_transaction" };
      return reportVerdict(transaction);
    },

    async parseWebhook({ rawBody, query }): Promise<WebhookOutcome> {
      const fields = tranzilaFields(rawBody, query);
      const paymentId = fields.get("p") ?? undefined;
      const callbackKey = fields.get("k") ?? undefined;
      const index = fields.get("index") ?? "";
      const response = fields.get("Response") ?? "";
      if (!paymentId || !callbackKey)
        return {
          kind: "rejected",
          reason: "tranzila message without reference",
          status: 400,
        };
      const payload = scrub({
        Response: response,
        index,
        sum: fields.get("sum"),
        currency: fields.get("currency"),
      }) as Record<string, unknown>;
      if (!/^\d{1,12}$/.test(index))
        return {
          kind: "ignored",
          eventId: `${paymentId}:noindex:${response}`,
          eventType: "notify.without_index",
          signatureValid: false,
          payload,
        };
      return {
        kind: "event",
        eventId: `${index}:${response}`,
        eventType: "notify",
        signatureValid: false,
        payload,
        paymentId,
        callbackKey,
        lookupHint: { index },
      };
    },

    async refund() {
      return { status: "manual" };
    },
  };
}
