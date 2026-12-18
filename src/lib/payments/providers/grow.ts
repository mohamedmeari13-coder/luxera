import type { ProviderEnvironment } from "@/db/schema/_shared";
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
 * Grow (formerly Meshulam) "Light server" API. Docs read 2026-12-11 at
 * https://developers.grow.business/reference/: create-payment-process, regular-payment-response,
 * server-response (callback), approve-transaction-4, get-payment-process-info,
 * response-get-payment-info, refund-transaction. Requests are form data; amounts are shekels.
 *
 * Grow does not sign its callback. The callback only tells this store to ask Grow, with the
 * process token Grow gave this server (never sent to the browser), via getPaymentProcessInfo.
 * Grow requires approveTransaction after each successful payment.
 */

const API: Record<ProviderEnvironment, string> = {
  test: "https://sandbox.meshulam.co.il/api/light/server/1.0",
  live: "https://secure.meshulam.co.il/api/light/server/1.0",
};

type Keys = { USER_ID: string; PAGE_CODE: string };

/** +972501234567 → 0501234567; anything that is not an Israeli mobile number → null. */
export function israeliMobile(phone: string | null): string | null {
  const digits = (phone ?? "").replace(/[^\d+]/g, "");
  const match = /^(?:\+972|972|0)(5\d{8})$/.exec(digits);
  return match ? `0${match[1]}` : null;
}

/** Grow asks for "at least two names" and no special characters. */
export function growName(name: string): string | null {
  const clean = name
    .replace(/[^\p{L}\p{M} '-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean.split(" ").filter((part) => part.length > 0).length >= 2
    ? clean
    : null;
}

/** Our payment id without hyphens: Grow refuses special characters in custom fields. */
export const growReference = (paymentId: string) => paymentId.replace(/-/g, "");

/** One transaction of a payment process as a verdict. */
export function growVerdict(
  transaction: unknown,
  expectedReference?: string,
): Verdict {
  const code = text(dig(transaction, "statusCode"));
  const verdict: Verdict = {
    status: code === "2" ? "captured" : "pending",
    currency: "ILS",
    amountMinor: toMinor(dig(transaction, "sum"), "ILS") ?? undefined,
    method:
      { "1": "card", "6": "bit", "13": "apple_pay", "14": "google_pay" }[
        text(dig(transaction, "transactionTypeId")) ?? ""
      ] ?? undefined,
    cardBrand: text(dig(transaction, "cardBrand")),
  };
  const last4 = text(dig(transaction, "cardSuffix"));
  if (last4 && /^\d{4}$/.test(last4)) verdict.cardLast4 = last4;
  const installments = Number(dig(transaction, "allPaymentsNum"));
  if (Number.isInteger(installments) && installments >= 1)
    verdict.installments = installments;
  const transactionId = text(dig(transaction, "transactionId"));
  const transactionToken = text(dig(transaction, "transactionToken"));
  if (transactionId && transactionToken)
    verdict.providerData = { transactionId, transactionToken };
  if (expectedReference) verdict.reference = expectedReference;
  return verdict;
}

/** The fields approveTransaction wants, taken from Grow's own description of the transaction. */
const approveFields = [
  "transactionId",
  "transactionToken",
  "transactionTypeId",
  "paymentType",
  "sum",
  "firstPaymentSum",
  "periodicalPaymentSum",
  "paymentsNum",
  "allPaymentsNum",
  "paymentDate",
  "asmachta",
  "description",
  "fullName",
  "payerPhone",
  "payerEmail",
  "cardSuffix",
  "cardType",
  "cardTypeCode",
  "cardBrand",
  "cardBrandCode",
  "cardExp",
] as const;

export function growAdapter(
  keys: Keys,
  mode: ProviderEnvironment,
  fetcher: Fetcher,
): PaymentAdapter {
  const request = (method: string, fields: Record<string, string>) => {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    return call(fetcher, "Grow", `${API[mode]}/${method}`, {
      method: "POST",
      body: form,
    });
  };
  const succeeded = (json: unknown) => Number(dig(json, "status")) === 1;
  const problem = (json: unknown, fallback: string) =>
    text(dig(json, "err", "message")) ?? fallback;

  async function processInfo(payment: StoredPayment): Promise<unknown[]> {
    const token = payment.providerData.processToken;
    if (!payment.providerPaymentId || !token)
      throw new ProviderError("no Grow payment process", false);
    const { ok, json } = await request("getPaymentProcessInfo", {
      pageCode: keys.PAGE_CODE,
      processId: payment.providerPaymentId,
      processToken: token,
    });
    if (!ok || !succeeded(json))
      throw new ProviderError(problem(json, "Grow lookup failed"), false);
    const list = dig(json, "data", "transactions");
    return Array.isArray(list) ? list : [];
  }

  return {
    code: "grow",

    async start(input) {
      const phone = israeliMobile(input.order.phone);
      const fullName = growName(input.order.customerName);
      if (input.currency !== "ILS" || !phone || !fullName)
        throw new ProviderError(
          "Grow needs shekels, an Israeli mobile number and a full name",
          false,
        );
      const fields: Record<string, string> = {
        pageCode: keys.PAGE_CODE,
        userId: keys.USER_ID,
        sum: toDecimal(input.amountMinor, "ILS"),
        successUrl: input.urls.success,
        cancelUrl: input.urls.cancel,
        notifyUrl: input.urls.webhook,
        description: `Order ${input.order.number.replace(/[^A-Za-z0-9]/g, "")}`,
        "pageField[fullName]": fullName,
        "pageField[phone]": phone,
        "pageField[email]": input.order.email,
        cField1: growReference(input.paymentId),
      };
      if (input.maxInstallments > 1)
        fields.maxPaymentNum = String(Math.min(12, input.maxInstallments));
      const { ok, json } = await request("createPaymentProcess", fields);
      const url = text(dig(json, "data", "url"));
      const processId = text(dig(json, "data", "processId"));
      const processToken = text(dig(json, "data", "processToken"));
      if (
        !ok ||
        !succeeded(json) ||
        !url?.startsWith("https://") ||
        !processId ||
        !processToken
      )
        throw new ProviderError(
          problem(json, "Grow did not create a payment page"),
          false,
        );
      return {
        kind: "redirect",
        url,
        providerPaymentId: processId,
        providerData: { processToken },
      };
    },

    async lookup(payment) {
      const transactions = await processInfo(payment);
      const paid = transactions.find((t) => text(dig(t, "statusCode")) === "2");
      return paid ? growVerdict(paid, payment.id) : { status: "pending" };
    },

    async acknowledge(payment) {
      const transactions = await processInfo(payment);
      const paid = transactions.find((t) => text(dig(t, "statusCode")) === "2");
      if (!paid) return;
      const fields: Record<string, string> = {
        pageCode: keys.PAGE_CODE,
        processId: payment.providerPaymentId ?? "",
        processToken: payment.providerData.processToken ?? "",
      };
      for (const name of approveFields) {
        const value = text(dig(paid, name));
        if (value !== undefined) fields[name] = value;
      }
      const { ok, json } = await request("approveTransaction", fields);
      if (!ok || !succeeded(json))
        throw new ProviderError(
          problem(json, "Grow did not accept the approval"),
          true,
        );
    },

    async parseWebhook({ rawBody, query }): Promise<WebhookOutcome> {
      const form = new URLSearchParams(rawBody);
      const read = (name: string) =>
        form.get(`data[${name}]`) ?? form.get(name) ?? undefined;
      const processId = read("processId");
      const paymentId = query.get("p") ?? undefined;
      const callbackKey = query.get("k") ?? undefined;
      if (!processId || !paymentId || !callbackKey)
        return {
          kind: "rejected",
          reason: "grow callback incomplete",
          status: 400,
        };
      const transactionId = read("transactionId") ?? "none";
      return {
        kind: "event",
        eventId: `${processId}:${transactionId}:${read("statusCode") ?? ""}`,
        eventType: "payment.callback",
        signatureValid: false,
        payload: scrub({
          processId,
          transactionId,
          statusCode: read("statusCode"),
          sum: read("sum"),
        }) as Record<string, unknown>,
        paymentId,
        providerPaymentId: processId,
        callbackKey,
        lookupHint: {},
      };
    },

    async refund(payment, amountMinor) {
      const { transactionId, transactionToken } = payment.providerData;
      if (!transactionId || !transactionToken)
        return { status: "failed", message: "Grow transaction not found" };
      const { ok, json } = await request("refundTransaction", {
        userId: keys.USER_ID,
        pageCode: keys.PAGE_CODE,
        transactionId,
        transactionToken,
        refundSum: toDecimal(amountMinor, "ILS"),
      });
      if (!ok || !succeeded(json))
        return {
          status: "failed",
          message: problem(json, "Grow refused the refund"),
        };
      return {
        status: "succeeded",
        providerRefundId: text(dig(json, "data", "transactionId")) ?? null,
      };
    },
  };
}
