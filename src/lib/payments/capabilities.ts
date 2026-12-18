import type { paymentProviderCodes } from "@/db/schema/payments";
import type { CurrencyCode } from "@/lib/money/currencies";

export type ProviderCode = (typeof paymentProviderCodes)[number];

export const paymentMethods = [
  "card",
  "paypal",
  "apple_pay",
  "google_pay",
  "bit",
] as const;
export type PaymentMethod = (typeof paymentMethods)[number];

/**
 * What each adapter can send to its provider. The owner narrows this per environment in
 * `payment_providers.supported_currencies` (a terminal may only accept shekels, for example).
 */
export const providerCapabilities: Record<
  ProviderCode,
  {
    /** Currencies the adapter knows how to send. */
    currencies: readonly CurrencyCode[];
    /** Switched on for these currencies when reference data is first loaded. */
    defaultCurrencies: readonly CurrencyCode[];
    /** What the customer can pay with on the provider's own page, when the account allows it. */
    methods: readonly PaymentMethod[];
    /**
     * Shown to customers until the owner says the account offers more: wallets and Bit must be
     * switched on with each provider first, so they are not promised by default.
     */
    defaultMethods: readonly PaymentMethod[];
    /** Can a refund be sent through the provider's API from this store. */
    refundsByApi: boolean;
  }
> = {
  stripe: {
    currencies: ["ILS", "EUR", "GBP", "USD"],
    defaultCurrencies: ["ILS", "EUR", "GBP", "USD"],
    methods: ["card", "apple_pay", "google_pay"],
    defaultMethods: ["card"],
    refundsByApi: true,
  },
  paypal: {
    currencies: ["ILS", "EUR", "GBP", "USD"],
    defaultCurrencies: ["ILS", "EUR", "GBP", "USD"],
    methods: ["paypal", "card"],
    defaultMethods: ["paypal"],
    refundsByApi: true,
  },
  payplus: {
    currencies: ["ILS", "USD", "EUR", "GBP"],
    defaultCurrencies: ["ILS"],
    methods: ["card", "bit", "apple_pay", "google_pay"],
    defaultMethods: ["card"],
    refundsByApi: true,
  },
  cardcom: {
    currencies: ["ILS", "USD", "EUR", "GBP"],
    defaultCurrencies: ["ILS"],
    methods: ["card", "bit", "google_pay"],
    defaultMethods: ["card"],
    refundsByApi: true,
  },
  tranzila: {
    currencies: ["ILS", "USD", "EUR", "GBP"],
    defaultCurrencies: ["ILS"],
    methods: ["card", "bit", "apple_pay", "google_pay"],
    defaultMethods: ["card"],
    // The documented credit call needs card details this store never holds: refunds are made in
    // Tranzila's own back office and recorded here.
    refundsByApi: false,
  },
  grow: {
    // Grow's payment process takes an amount with no currency: shekels only.
    currencies: ["ILS"],
    defaultCurrencies: ["ILS"],
    methods: ["card", "bit", "apple_pay", "google_pay"],
    defaultMethods: ["card"],
    refundsByApi: true,
  },
};

/** The names customers see on the payment step. */
export const providerNames: Record<ProviderCode, string> = {
  stripe: "Stripe",
  paypal: "PayPal",
  payplus: "PayPlus",
  cardcom: "Cardcom",
  tranzila: "Tranzila",
  grow: "Grow",
};
