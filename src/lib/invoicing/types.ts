import type { ProviderEnvironment } from "@/db/schema/_shared";
import type { CurrencyCode } from "@/lib/money/currencies";

/*
 * An invoicing service issues the store's tax documents (Israeli tax documents must come from
 * registered invoicing software). Each service sits behind this interface, like payment providers
 * and carriers: the store never numbers a tax document itself.
 */

export type InvoiceServiceCode = "morning";

export type DocumentLine = {
  description: string;
  sku: string | null;
  quantity: number;
  /** Per unit, as the customer paid it. */
  unitMinor: number;
  /** "included": VAT is inside the price; "added": on top of it; "exempt": no VAT (export, exempt dealer). */
  vat: "included" | "added" | "exempt";
  vatRateBps: number;
};

export type DocumentPayment = {
  /** YYYY-MM-DD */
  date: string;
  amountMinor: number;
  method: "card" | "paypal" | "app" | "other";
  cardBrand: string | null;
  last4: string | null;
  installments: number | null;
  app: "bit" | "apple_pay" | "google_pay" | null;
  transactionId: string | null;
};

export type DocumentInput = {
  kind: "invoice" | "credit_note";
  /** A VAT-registered dealer issues tax invoices; an exempt dealer receipts. */
  vatRegistered: boolean;
  lang: "he" | "en";
  currency: CurrencyCode;
  /** YYYY-MM-DD, the day of the payment (or the refund). */
  date: string;
  /** Our reference, printed on the document: "Order LX-7Q4K2M". */
  remarks: string;
  client: {
    name: string;
    email: string | null;
    address: string;
    city: string;
    zip: string | null;
    country: string;
    phone: string | null;
  };
  lines: DocumentLine[];
  /** How it was paid (invoices); empty for a credit note. */
  payments: DocumentPayment[];
  /** A credit note cancels this earlier document of the service. */
  linkedDocumentId: string | null;
};

export type IssuedDocument = {
  providerDocumentId: string;
  number: string;
  documentType: number;
  links: { origin?: string; he?: string; en?: string };
};

export interface InvoiceAdapter {
  readonly code: InvoiceServiceCode;
  readonly mode: ProviderEnvironment;
  issue(input: DocumentInput): Promise<IssuedDocument>;
}

/**
 * The service refused (bad data, account limits): nothing was issued. `unknown` means the answer was
 * lost, so the document may or may not exist and someone must look before trying again.
 */
export class InvoiceError extends Error {
  constructor(
    message: string,
    readonly unknown: boolean,
  ) {
    super(message);
    this.name = "InvoiceError";
  }
}
