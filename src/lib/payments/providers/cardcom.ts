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
 * Cardcom API v11, hosted "LowProfile" page. Source: the v11 Swagger definition,
 * https://secure.cardcom.solutions/swagger/v11/swagger.json (read 2026-12-11). Cardcom does not sign
 * its webhook, so a webhook only tells this store which LowProfile to ask about: the payment is
 * judged on the answer to LowProfile/GetLpResult, a call authenticated with the store's terminal.
 * Test and live differ by terminal (Cardcom gives a test terminal), not by address.
 */

const API = "https://secure.cardcom.solutions/api/v11";

type Keys = {
  TERMINAL_NUMBER: string;
  API_NAME: string;
  API_PASSWORD?: string;
};

/** Cardcom's currency ids: 1 shekel, 2 US dollar, otherwise the ISO 4217 number. */
export const cardcomCoin: Record<CurrencyCode, number> = {
  ILS: 1,
  USD: 2,
  EUR: 978,
  GBP: 826,
};
const coinCurrency = new Map(
  Object.entries(cardcomCoin).map(([code, id]) => [id, code as CurrencyCode]),
);

/** A LowProfileResult (webhook body or GetLpResult reply) as a verdict. */
export function lowProfileVerdict(result: unknown): Verdict {
  const code = Number(dig(result, "ResponseCode"));
  const info = dig(result, "TranzactionInfo");
  const infoCode = info ? Number(dig(info, "ResponseCode")) : NaN;
  const currency = coinCurrency.get(Number(dig(info, "CoinId")));
  const verdict: Verdict = {
    // Captured only for a finished charge with its transaction; pending codes (5117–5119) and a
    // page not yet paid stay pending until the order's time runs out.
    status:
      code === 0 && info && infoCode === 0
        ? "captured"
        : info && Number.isFinite(infoCode) && infoCode !== 0
          ? "failed"
          : "pending",
    reference: text(dig(result, "ReturnValue")),
    currency,
    method: "card",
  };
  if (currency)
    verdict.amountMinor = toMinor(dig(info, "Amount"), currency) ?? undefined;
  const transactionId = text(
    dig(info, "TranzactionId") ?? dig(result, "TranzactionId"),
  );
  if (transactionId) verdict.providerData = { transactionId };
  const last4 = text(dig(info, "Last4CardDigitsString"));
  if (last4 && /^\d{4}$/.test(last4)) verdict.cardLast4 = last4;
  const brand = text(dig(info, "Brand"));
  if (brand) verdict.cardBrand = brand;
  const installments = Number(dig(info, "NumberOfPayments"));
  if (Number.isInteger(installments) && installments >= 1)
    verdict.installments = installments;
  if (verdict.status === "failed") {
    verdict.failureCode = String(infoCode);
    verdict.failureMessage = text(dig(info, "Description"));
  }
  return verdict;
}

export function cardcomAdapter(keys: Keys, fetcher: Fetcher): PaymentAdapter {
  const terminal = Number(keys.TERMINAL_NUMBER);
  const request = (path: string, body: unknown) =>
    call(fetcher, "Cardcom", `${API}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const problem = (json: unknown, fallback: string) =>
    text(dig(json, "Description")) ?? fallback;

  return {
    code: "cardcom",

    async start(input) {
      const installments =
        input.currency === "ILS" && input.maxInstallments > 1
          ? {
              MinNumOfPayments: 1,
              MaxNumOfPayments: Math.min(36, input.maxInstallments),
            }
          : undefined;
      const { ok, json } = await request("/LowProfile/Create", {
        TerminalNumber: terminal,
        ApiName: keys.API_NAME,
        Operation: "ChargeOnly",
        ReturnValue: input.paymentId,
        Amount: Number(toDecimal(input.amountMinor, input.currency)),
        ISOCoinId: cardcomCoin[input.currency],
        SuccessRedirectUrl: input.urls.success,
        FailedRedirectUrl: input.urls.failure,
        CancelRedirectUrl: input.urls.cancel,
        WebHookUrl: input.urls.webhook,
        ProductName: `Order ${input.order.number}`,
        Language: input.locale === "he" ? "he" : "en",
        UIDefinition: {
          CardOwnerNameValue: input.order.customerName.slice(0, 50),
          CardOwnerEmailValue: input.order.email,
          ...(input.order.phone && { CardOwnerPhoneValue: input.order.phone }),
        },
        ...(installments && { AdvancedDefinition: installments }),
      });
      const lowProfileId = text(dig(json, "LowProfileId"));
      const url = text(dig(json, "Url"));
      if (
        !ok ||
        Number(dig(json, "ResponseCode")) !== 0 ||
        !lowProfileId ||
        !url?.startsWith("https://")
      )
        throw new ProviderError(
          problem(json, "Cardcom did not create a payment page"),
          false,
        );
      return { kind: "redirect", url, providerPaymentId: lowProfileId };
    },

    async lookup(payment) {
      if (!payment.providerPaymentId)
        throw new ProviderError("no Cardcom page", false);
      const { ok, json } = await request("/LowProfile/GetLpResult", {
        TerminalNumber: terminal,
        ApiName: keys.API_NAME,
        LowProfileId: payment.providerPaymentId,
      });
      if (!ok)
        throw new ProviderError(problem(json, "Cardcom lookup failed"), false);
      return lowProfileVerdict(json);
    },

    async parseWebhook({ rawBody, query }): Promise<WebhookOutcome> {
      let body: unknown;
      try {
        body = JSON.parse(rawBody);
      } catch {
        return {
          kind: "rejected",
          reason: "cardcom body is not JSON",
          status: 400,
        };
      }
      const lowProfileId = text(dig(body, "LowProfileId"));
      const paymentId = query.get("p") ?? undefined;
      const callbackKey = query.get("k") ?? undefined;
      if (!lowProfileId || !paymentId || !callbackKey)
        return {
          kind: "rejected",
          reason: "cardcom webhook incomplete",
          status: 400,
        };
      const transaction = text(dig(body, "TranzactionId")) ?? "none";
      return {
        kind: "event",
        eventId: `${lowProfileId}:${transaction}:${text(dig(body, "ResponseCode")) ?? ""}`,
        eventType: "lowprofile.result",
        signatureValid: false,
        payload: scrub({
          LowProfileId: lowProfileId,
          ResponseCode: dig(body, "ResponseCode"),
          TranzactionId: dig(body, "TranzactionId"),
          ReturnValue: dig(body, "ReturnValue"),
        }) as Record<string, unknown>,
        paymentId,
        providerPaymentId: lowProfileId,
        callbackKey,
        lookupHint: {},
      };
    },

    async refund(payment, amountMinor) {
      const transactionId = payment.providerData.transactionId;
      if (!keys.API_PASSWORD) return { status: "manual" };
      if (!transactionId)
        return { status: "failed", message: "Cardcom transaction not found" };
      const partial = amountMinor < payment.capturedMinor;
      const { ok, json } = await request(
        "/Transactions/RefundByTransactionId",
        {
          ApiName: keys.API_NAME,
          ApiPassword: keys.API_PASSWORD,
          TransactionId: Number(transactionId),
          ...(partial && {
            PartialSum: Number(toDecimal(amountMinor, payment.currency)),
          }),
          AllowMultipleRefunds: true,
        },
      );
      if (!ok || Number(dig(json, "ResponseCode")) !== 0)
        return {
          status: "failed",
          message: problem(json, "Cardcom refused the refund"),
        };
      return {
        status: "succeeded",
        providerRefundId: text(dig(json, "NewTranzactionId")) ?? null,
      };
    },
  };
}
