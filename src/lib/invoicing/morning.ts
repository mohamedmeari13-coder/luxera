import { z } from "zod";
import type { ProviderEnvironment } from "@/db/schema/_shared";
import { toDecimal, type Fetcher } from "@/lib/payments/http";
import { httpsUrl } from "@/lib/security/urls";
import {
  InvoiceError,
  type DocumentInput,
  type DocumentPayment,
  type InvoiceAdapter,
  type IssuedDocument,
} from "./types";

/*
 * Morning (formerly Green Invoice, חשבונית ירוקה). Written from Morning's published OpenAPI file
 * (developers.morning.co, read on 2026-12-17); not yet tried against its sandbox, which needs the
 * owner's sandbox keys.
 *
 * - Keys: an API key's client id and secret, exchanged for a bearer token valid one hour
 *   (POST {idp}/idp/v1/oauth/token, grant_type client_credentials).
 * - Documents: POST {api}/documents. Types used: 320 tax invoice / receipt, 400 receipt (exempt
 *   dealer), 330 credit invoice linked to the original with linkType "cancel".
 * - Morning has no idempotency key; it refuses an identical request (error 1010), and the store
 *   writes its own record before asking, so a lost answer is checked by a person, never re-sent.
 */

const hosts: Record<ProviderEnvironment, { idp: string; api: string }> = {
  live: {
    idp: "https://api.morning.co",
    api: "https://api.greeninvoice.co.il/api/v1",
  },
  test: {
    idp: "https://api.sandbox.morning.dev",
    api: "https://sandbox.d.greeninvoice.co.il/api/v1",
  },
};

export const DOCUMENT_TYPES = {
  taxInvoiceReceipt: 320,
  receipt: 400,
  creditInvoice: 330,
} as const;

const tokenReply = z.object({
  accessToken: z.string().min(10),
  expiresAt: z.number(),
});

/** Keeps only plain https links to the document: they are opened from the panel. */
function secureLinks(
  links: { origin?: string; he?: string; en?: string } | undefined,
): { origin?: string; he?: string; en?: string } {
  const kept: { origin?: string; he?: string; en?: string } = {};
  for (const key of ["origin", "he", "en"] as const) {
    const url = httpsUrl(links?.[key]);
    if (url) kept[key] = url;
  }
  return kept;
}

const documentReply = z.object({
  id: z.string().min(1),
  number: z.union([z.number(), z.string()]),
  type: z.number(),
  url: z
    .object({
      origin: z.string().optional(),
      he: z.string().optional(),
      en: z.string().optional(),
    })
    .partial()
    .optional(),
});

const errorReply = z
  .object({
    errorCode: z.union([z.number(), z.string()]).optional(),
    errorMessage: z.string().optional(),
    error: z.string().optional(),
    error_description: z.string().optional(),
  })
  .partial();

const cardTypes: Record<string, number> = {
  isracard: 1,
  visa: 2,
  mastercard: 3,
  amex: 4,
  "american express": 4,
  diners: 5,
};

const appTypes: Record<NonNullable<DocumentPayment["app"]>, number> = {
  bit: 1,
  google_pay: 5,
  apple_pay: 6,
};

/** One payment as Morning's payment row. */
export function paymentRow(
  payment: DocumentPayment,
  currency: string,
): Record<string, unknown> {
  const base = {
    date: payment.date,
    price: Number(toDecimal(payment.amountMinor, currency as "ILS")),
    currency,
  };
  if (payment.method === "paypal")
    return {
      ...base,
      type: 5,
      ...(payment.transactionId && { transactionId: payment.transactionId }),
    };
  if (payment.method === "app" && payment.app)
    return {
      ...base,
      type: 10,
      appType: appTypes[payment.app],
      ...(payment.transactionId && { transactionId: payment.transactionId }),
    };
  // Card processors (and anything else taken through one) are card payments.
  const installments = payment.installments ?? 1;
  return {
    ...base,
    type: 3,
    cardType: cardTypes[(payment.cardBrand ?? "").toLowerCase()] ?? 0,
    ...(payment.last4 && /^\d{4}$/.test(payment.last4)
      ? { cardNum: payment.last4 }
      : {}),
    dealType: installments > 1 ? 2 : 1,
    numPayments: Math.min(Math.max(installments, 1), 36),
  };
}

/** The request body for POST /documents. Exported for tests. */
export function documentBody(
  input: DocumentInput,
  mode: ProviderEnvironment,
): Record<string, unknown> {
  const type =
    input.kind === "credit_note"
      ? DOCUMENT_TYPES.creditInvoice
      : input.vatRegistered
        ? DOCUMENT_TYPES.taxInvoiceReceipt
        : DOCUMENT_TYPES.receipt;
  const exemptOnly = input.lines.every((line) => line.vat === "exempt");
  const mixed =
    !exemptOnly && input.lines.some((line) => line.vat === "exempt");
  const money = (minor: number) => Number(toDecimal(minor, input.currency));
  return {
    type,
    lang: input.lang,
    currency: input.currency,
    // 0: VAT as the business is registered; 1: the whole document is VAT-free; 2: mixed rows.
    vatType: !input.vatRegistered ? 0 : exemptOnly ? 1 : mixed ? 2 : 0,
    date: input.date,
    remarks: input.remarks,
    signed: true,
    rounding: false,
    client: {
      name: input.client.name,
      // Sandbox documents are not emailed to anyone: only live documents reach the customer.
      emails: mode === "live" && input.client.email ? [input.client.email] : [],
      address: input.client.address,
      city: input.client.city,
      ...(input.client.zip && { zip: input.client.zip }),
      country: input.client.country,
      ...(input.client.phone && { mobile: input.client.phone }),
      add: false,
    },
    income: input.lines.map((line) => ({
      description: line.description.slice(0, 200),
      ...(line.sku && { catalogNum: line.sku }),
      quantity: line.quantity,
      price: money(line.unitMinor),
      currency: input.currency,
      // 0: VAT added on top; 1: included in the price; 2: exempt.
      vatType: line.vat === "added" ? 0 : line.vat === "included" ? 1 : 2,
      ...(line.vat !== "exempt" && { vatRate: line.vatRateBps / 10000 }),
    })),
    ...(input.payments.length > 0 && {
      payment: input.payments.map((payment) =>
        paymentRow(payment, input.currency),
      ),
    }),
    ...(input.linkedDocumentId && {
      linkedDocumentIds: [input.linkedDocumentId],
      linkType: "cancel",
    }),
  };
}

export function morningAdapter(options: {
  mode: ProviderEnvironment;
  clientId: string;
  clientSecret: string;
  fetcher?: Fetcher;
}): InvoiceAdapter {
  const fetcher: Fetcher = options.fetcher ?? ((url, init) => fetch(url, init));
  const host = hosts[options.mode];
  let token: { value: string; until: number } | null = null;

  async function send(
    url: string,
    init: RequestInit,
    sent: boolean,
  ): Promise<{ status: number; json: unknown }> {
    let response: Response;
    try {
      response = await fetcher(url, {
        ...init,
        cache: "no-store",
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      // Once a document request has left, a lost answer means we cannot know if it was issued.
      throw new InvoiceError("Morning could not be reached", sent);
    }
    const text = await response.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (response.status >= 500)
      throw new InvoiceError(`Morning answered ${response.status}`, sent);
    return { status: response.status, json };
  }

  function refusal(status: number, json: unknown): InvoiceError {
    const parsed = errorReply.safeParse(json);
    const detail = parsed.success
      ? [
          parsed.data.errorCode,
          parsed.data.errorMessage ??
            parsed.data.error_description ??
            parsed.data.error,
        ]
          .filter((part) => part !== undefined && part !== "")
          .join(": ")
      : "";
    return new InvoiceError(
      `Morning refused (${status}${detail ? `, ${detail}` : ""})`,
      false,
    );
  }

  async function accessToken(): Promise<string> {
    if (token && token.until > Date.now() + 60_000) return token.value;
    const reply = await send(
      `${host.idp}/idp/v1/oauth/token`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          grant_type: "client_credentials",
          client_id: options.clientId,
          client_secret: options.clientSecret,
        }),
      },
      false,
    );
    if (reply.status !== 200) throw refusal(reply.status, reply.json);
    const parsed = tokenReply.safeParse(reply.json);
    if (!parsed.success)
      throw new InvoiceError(
        "Morning's sign-in answer was not understood",
        false,
      );
    token = {
      value: parsed.data.accessToken,
      until: parsed.data.expiresAt * 1000,
    };
    return token.value;
  }

  return {
    code: "morning",
    mode: options.mode,
    async issue(input: DocumentInput): Promise<IssuedDocument> {
      const bearer = await accessToken();
      const reply = await send(
        `${host.api}/documents`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${bearer}`,
          },
          body: JSON.stringify(documentBody(input, options.mode)),
        },
        true,
      );
      if (reply.status === 401) token = null;
      if (reply.status !== 200 && reply.status !== 201)
        throw refusal(reply.status, reply.json);
      const parsed = documentReply.safeParse(reply.json);
      if (!parsed.success)
        // Morning said yes but the answer is unreadable: the document probably exists.
        throw new InvoiceError("Morning's answer was not understood", true);
      return {
        providerDocumentId: parsed.data.id,
        number: String(parsed.data.number),
        documentType: parsed.data.type,
        links: secureLinks(parsed.data.url),
      };
    },
  };
}
