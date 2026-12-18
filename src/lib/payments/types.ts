import type { ProviderEnvironment } from "@/db/schema/_shared";
import type { Locale } from "@/i18n/config";
import type { CurrencyCode } from "@/lib/money/currencies";
import type { ProviderCode } from "./capabilities";

/*
 * The contract every payment provider adapter meets. Customers always pay on the provider's own
 * page (hosted checkout), so card numbers and CVV never reach this store. An adapter never decides
 * that an order is paid: it reports what the provider said, through a signed message or a direct
 * server-to-server question, and the payment core checks the amount, currency and reference.
 */

/** What an adapter needs to start a payment. Amounts are minor units (agorot, cents, pence). */
export type StartInput = {
  paymentId: string;
  idempotencyKey: string;
  amountMinor: number;
  currency: CurrencyCode;
  locale: Locale;
  maxInstallments: number;
  order: {
    number: string;
    email: string;
    phone: string | null;
    customerName: string;
    /** Each piece at what is really paid for it (after any discount). With delivery and added tax,
     * the lines add up exactly to `amountMinor`. */
    items: Array<{ name: string; quantity: number; unitMinor: number }>;
    deliveryMinor: number;
    deliveryLabel: string;
    /** Tax added on top of the prices (0 where prices include tax). */
    addedTaxMinor: number;
    taxLabel: string;
    address: {
      line1: string;
      line2?: string;
      city: string;
      region?: string;
      postalCode?: string;
      countryCode: string;
    } | null;
  };
  urls: {
    /** Where the customer lands after paying (the result is still checked on the server). */
    success: string;
    cancel: string;
    failure: string;
    /** Where the provider sends its server-to-server message. */
    webhook: string;
    /** For providers that send the customer back with the result in a form post. */
    returnHandler: string;
  };
};

export type StartResult =
  | {
      kind: "redirect";
      url: string;
      providerPaymentId: string;
      providerData?: Record<string, string>;
    }
  | {
      /** The browser must post a form to the provider's page (Tranzila). */
      kind: "post";
      url: string;
      fields: Record<string, string>;
      providerPaymentId: null;
      providerData?: Record<string, string>;
    };

/** A payment as stored, as adapters see it when asking the provider about it. */
export type StoredPayment = {
  id: string;
  environment: ProviderEnvironment;
  providerPaymentId: string | null;
  providerData: Record<string, string>;
  amountMinor: number;
  currency: CurrencyCode;
  capturedMinor: number;
  createdAt: Date;
};

/** What the provider said about a payment, after its message was authenticated or looked up. */
export type Verdict = {
  status:
    | "captured"
    | "failed"
    | "cancelled"
    | "pending"
    /** PayPal: the customer approved; the store must now capture. */
    | "approved";
  /** Our payment id as the provider echoed it back, when it does. */
  reference?: string;
  /** Set when the provider's own id for the payment is only known now (Tranzila's index). */
  providerPaymentId?: string;
  amountMinor?: number;
  currency?: string;
  method?: string;
  cardBrand?: string;
  cardLast4?: string;
  installments?: number;
  failureCode?: string;
  failureMessage?: string;
  /** References kept for later: refunds, approval, lookups. Never card data. */
  providerData?: Record<string, string>;
};

export type WebhookRequest = {
  headers: Headers;
  rawBody: string;
  query: URLSearchParams;
};

export type WebhookOutcome =
  /** Not from the provider, or malformed: answered with an error and not stored. */
  | { kind: "rejected"; reason: string; status: 400 | 401 }
  /** Genuine but about nothing this store acts on. */
  | {
      kind: "ignored";
      eventId: string;
      eventType: string;
      signatureValid: boolean;
      payload: Record<string, unknown>;
    }
  | {
      kind: "event";
      eventId: string;
      eventType: string;
      /** True when the message itself was signed and the signature checked out. */
      signatureValid: boolean;
      payload: Record<string, unknown>;
      /** How to find our payment. */
      paymentId?: string;
      providerPaymentId?: string;
      /** The secret from the callback address, for providers that do not sign their messages. */
      callbackKey?: string;
      /** Present when the message was signed and can be acted on as is. */
      verdict?: Verdict;
      /** Unsigned messages: ask the provider before acting (with this hint, e.g. a transaction index). */
      lookupHint?: Record<string, string>;
    };

export type RefundResult =
  | { status: "succeeded" | "pending"; providerRefundId: string | null }
  | { status: "failed"; message: string }
  /** The provider offers no API refund for this store: it is made in the provider's back office. */
  | { status: "manual" };

export interface PaymentAdapter {
  readonly code: ProviderCode;
  start(input: StartInput): Promise<StartResult>;
  /** Asks the provider, server to server, where this payment stands. */
  lookup(
    payment: StoredPayment,
    hint?: Record<string, string>,
  ): Promise<Verdict>;
  /** PayPal only: takes the money after the customer approved. */
  capture?(payment: StoredPayment): Promise<Verdict>;
  parseWebhook(request: WebhookRequest): Promise<WebhookOutcome>;
  /** Grow: acknowledges a payment it reported (required by its API). */
  acknowledge?(payment: StoredPayment, verdict: Verdict): Promise<void>;
  /** Stops an unfinished payment so it cannot be completed later, where the provider allows it. */
  cancel?(payment: StoredPayment): Promise<void>;
  refund(
    payment: StoredPayment,
    amountMinor: number,
    idempotencyKey: string,
  ): Promise<RefundResult>;
}

/** A provider answered with an error or could not be reached. The message is safe to log. */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}
