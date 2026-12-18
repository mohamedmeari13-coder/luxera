import { and, asc, desc, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import type { ProviderEnvironment } from "@/db/schema/_shared";
import { auditStaff, auditSystem } from "@/lib/audit";
import { isCurrencyCode } from "@/lib/money/currencies";
import { splitPaid } from "@/lib/money/split";
import { storeDay, taxOn } from "@/lib/tax/engine";
import { storeCountry, taxSettings } from "@/lib/tax/settings";
import type { InvoiceResolver } from "./keys";
import {
  InvoiceError,
  type DocumentInput,
  type DocumentLine,
  type DocumentPayment,
} from "./types";

/*
 * Tax documents for orders, issued by the invoicing service (lib/invoicing/morning.ts).
 *
 * - An invoice is issued once per paid order: automatically when the payment is confirmed (if tax
 *   documents are switched on), or by staff from the order page. A credit note follows each refund.
 * - The record is written before the service is asked ("issuing"); the answer completes it. A lost
 *   answer leaves it "unknown" until someone checks in the service, so nothing is issued twice.
 * - Domestic sales carry the VAT checkout worked out. Sales abroad are exports: no Israeli VAT, and
 *   any foreign tax collected (EU IOSS, UK) is named in the remarks. A domestic sale taken without a
 *   tax rule is refused rather than issued without VAT. What each document says is for the owner's
 *   accountant to confirm.
 */

export class InvoicingRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvoicingRefused";
  }
}

type DocumentRow = typeof s.invoiceDocuments.$inferSelect;

export async function orderDocuments(
  db: Database,
  orderId: string,
): Promise<DocumentRow[]> {
  return db
    .select()
    .from(s.invoiceDocuments)
    .where(eq(s.invoiceDocuments.orderId, orderId))
    .orderBy(asc(s.invoiceDocuments.createdAt));
}

/** Hebrew for orders in Hebrew, and in Arabic when delivered in Israel; English otherwise. */
export function documentLang(
  locale: string,
  country: string | null | undefined,
): "he" | "en" {
  if (locale === "he") return "he";
  if (locale === "ar" && country === "IL") return "he";
  return "en";
}

const words = {
  he: {
    delivery: "משלוח",
    order: "הזמנה",
    refund: "זיכוי עבור הזמנה",
    foreignTax: "כולל מס שנגבה במדינת היעד",
    afterDiscount: "אחרי הנחה",
    discounts: "הנחות",
  },
  en: {
    delivery: "Delivery",
    order: "Order",
    refund: "Refund for order",
    foreignTax: "Includes tax collected for the destination country",
    afterDiscount: "after discount",
    discounts: "Discounts",
  },
};

const appOf = (method: string | null): DocumentPayment["app"] =>
  method === "bit" || method === "apple_pay" || method === "google_pay"
    ? method
    : null;

type Treatment = {
  /** VAT treatment of the lines. */
  vat: DocumentLine["vat"];
  /** The VAT rate on the main piece, used for delivery and credit notes. */
  mainRateBps: number;
  domesticTaxMinor: number;
  foreignTaxMinor: number;
};

async function treatmentFor(
  db: Database,
  order: typeof s.orders.$inferSelect,
  items: Array<typeof s.orderItems.$inferSelect>,
  vatRegistered: boolean,
): Promise<Treatment> {
  const parts = order.taxBreakdown ?? [];
  const domesticTaxMinor = parts
    .filter((part) => part.scheme === "domestic")
    .reduce((sum, part) => sum + part.amountMinor, 0);
  const foreignTaxMinor = order.taxMinor - domesticTaxMinor;
  const main = items.reduce<(typeof items)[number] | null>(
    (best, item) => (!best || item.totalMinor > best.totalMinor ? item : best),
    null,
  );
  const mainRateBps = main?.taxRateBps ?? 0;
  if (!vatRegistered)
    return {
      vat: "exempt",
      mainRateBps: 0,
      domesticTaxMinor: 0,
      foreignTaxMinor,
    };
  const home = await storeCountry(db);
  const domestic = order.shippingAddress?.countryCode === home;
  if (domestic && domesticTaxMinor === 0)
    throw new InvoicingRefused(
      `This order was taken without a VAT rule for ${home}, so its invoice would show no VAT. Switch on the VAT rule (Settings, Tax), and record this order's invoice in Morning by hand.`,
    );
  if (!domestic)
    return {
      vat: "exempt",
      mainRateBps: 0,
      domesticTaxMinor: 0,
      foreignTaxMinor,
    };
  return {
    vat: order.pricesIncludeTax ? "included" : "added",
    mainRateBps,
    domesticTaxMinor,
    foreignTaxMinor: 0,
  };
}

/** What the service is asked to issue for an order: its pieces, delivery and how it was paid. */
export async function invoiceInput(
  db: Database,
  orderId: string,
): Promise<{
  input: DocumentInput;
  order: typeof s.orders.$inferSelect;
  environment: ProviderEnvironment;
  taxMinor: number;
}> {
  const { business } = await taxSettings(db);
  if (!business)
    throw new InvoicingRefused(
      "Fill in the business details (Settings, Tax) before issuing tax documents.",
    );
  const [order] = await db
    .select()
    .from(s.orders)
    .where(eq(s.orders.id, orderId));
  if (!order) throw new InvoicingRefused("Order not found.");
  if (!order.paidAt)
    throw new InvoicingRefused("Only a paid order gets a tax document.");
  if (!isCurrencyCode(order.currencyCode))
    throw new InvoicingRefused(
      "The order's currency is not one the store uses.",
    );
  const [items, taken] = await Promise.all([
    db.select().from(s.orderItems).where(eq(s.orderItems.orderId, orderId)),
    db
      .select()
      .from(s.payments)
      .where(
        and(
          eq(s.payments.orderId, orderId),
          sql`${s.payments.capturedMinor} > 0`,
        ),
      )
      .orderBy(asc(s.payments.createdAt)),
  ]);
  if (taken.length === 0)
    throw new InvoicingRefused("The order has no confirmed payment.");
  const environment = taken[0]!.environment;
  const treatment = await treatmentFor(
    db,
    order,
    items,
    business.vatRegistered,
  );
  const lang = documentLang(order.locale, order.shippingAddress?.countryCode);
  const w = words[lang];
  const address = order.billingAddress ?? order.shippingAddress;
  // A discounted piece is invoiced at what was really paid for it. When the discount does not divide
  // evenly by the quantity, the last unit carries the odd cents on a line of its own.
  const lines: DocumentLine[] = items.flatMap((item) => {
    const line = {
      description: [
        item.title,
        item.variantTitle,
        item.discountMinor > 0 ? w.afterDiscount : null,
      ]
        .filter(Boolean)
        .join(", "),
      sku: item.sku,
      vat:
        treatment.vat !== "exempt" && item.taxRateBps > 0
          ? treatment.vat
          : ("exempt" as const),
      vatRateBps: treatment.vat === "exempt" ? 0 : item.taxRateBps,
    };
    if (item.discountMinor <= 0)
      return [
        { ...line, quantity: item.quantity, unitMinor: item.unitPriceMinor },
      ];
    return splitPaid(item.totalMinor, item.quantity).map((part) => ({
      ...line,
      ...part,
    }));
  });
  if (order.shippingMinor > 0) {
    const itemsTax = items.reduce((sum, item) => sum + item.taxMinor, 0);
    const shippingTaxed =
      treatment.vat !== "exempt" && treatment.domesticTaxMinor > itemsTax;
    lines.push({
      description: w.delivery,
      sku: null,
      quantity: 1,
      unitMinor: order.shippingMinor,
      vat: shippingTaxed ? treatment.vat : "exempt",
      vatRateBps: shippingTaxed ? treatment.mainRateBps : 0,
    });
  }
  const remarks = [
    `${w.order} ${order.number}`,
    ...(order.discountMinor > 0
      ? [
          `${w.discounts}: ${[
            order.couponCode,
            order.pointsUsed > 0 ? `${order.pointsUsed} pts` : null,
          ]
            .filter(Boolean)
            .join(", ")}`,
        ]
      : []),
    ...(treatment.foreignTaxMinor > 0 ? [w.foreignTax] : []),
  ].join(". ");
  return {
    order,
    environment,
    taxMinor: treatment.domesticTaxMinor,
    input: {
      kind: "invoice",
      vatRegistered: business.vatRegistered,
      lang,
      currency: order.currencyCode,
      date: storeDay(order.paidAt),
      remarks,
      client: {
        name: address?.fullName ?? order.email,
        email: order.email,
        address: [address?.line1, address?.line2].filter(Boolean).join(", "),
        city: address?.city ?? "",
        zip: address?.postalCode ?? null,
        country: address?.countryCode ?? "IL",
        phone: address?.phone ?? order.phone ?? null,
      },
      lines,
      payments: taken.map((payment) => ({
        date: storeDay(order.paidAt!),
        amountMinor: payment.capturedMinor,
        method:
          payment.provider === "paypal"
            ? "paypal"
            : appOf(payment.method)
              ? "app"
              : "card",
        cardBrand: payment.cardBrand,
        last4: payment.cardLast4,
        installments: payment.installments,
        app: appOf(payment.method),
        transactionId: payment.providerPaymentId,
      })),
      linkedDocumentId: null,
    },
  };
}

function isUniqueViolation(error: unknown): boolean {
  const code =
    (error as { code?: string; cause?: { code?: string } })?.code ??
    (error as { cause?: { code?: string } })?.cause?.code;
  return code === "23505";
}

async function runIssue(
  db: Database,
  resolve: InvoiceResolver,
  row: DocumentRow,
  input: DocumentInput,
): Promise<DocumentRow> {
  const adapter = resolve(row.environment);
  if (!adapter) {
    const [failed] = await db
      .update(s.invoiceDocuments)
      .set({
        status: "failed",
        error: `Morning's ${row.environment} keys are not on the server.`,
        updatedAt: new Date(),
      })
      .where(eq(s.invoiceDocuments.id, row.id))
      .returning();
    return failed!;
  }
  try {
    const issued = await adapter.issue(input);
    const [done] = await db
      .update(s.invoiceDocuments)
      .set({
        status: "issued",
        providerDocumentId: issued.providerDocumentId,
        number: issued.number,
        documentType: issued.documentType,
        links: issued.links,
        error: null,
        issuedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(s.invoiceDocuments.id, row.id))
      .returning();
    return done!;
  } catch (error) {
    if (!(error instanceof InvoiceError)) throw error;
    const [after] = await db
      .update(s.invoiceDocuments)
      .set({
        status: error.unknown ? "unknown" : "failed",
        error: error.message.slice(0, 500),
        updatedAt: new Date(),
      })
      .where(eq(s.invoiceDocuments.id, row.id))
      .returning();
    return after!;
  }
}

/** A paid order the job could not invoice: a failed attempt with the reason, so it is not retried blindly. */
async function recordRefusal(
  db: Database,
  orderId: string,
  message: string,
): Promise<void> {
  const [order] = await db
    .select()
    .from(s.orders)
    .where(eq(s.orders.id, orderId));
  if (!order?.paidAt || !isCurrencyCode(order.currencyCode)) return;
  const [payment] = await db
    .select({ environment: s.payments.environment })
    .from(s.payments)
    .where(
      and(
        eq(s.payments.orderId, orderId),
        sql`${s.payments.capturedMinor} > 0`,
      ),
    )
    .limit(1);
  if (!payment) return;
  await db.insert(s.invoiceDocuments).values({
    orderId,
    kind: "invoice",
    provider: "morning",
    environment: payment.environment,
    status: "failed",
    lang: documentLang(order.locale, order.shippingAddress?.countryCode),
    currencyCode: order.currencyCode,
    amountMinor: order.totalMinor,
    error: message.slice(0, 500),
  });
}

/**
 * Issues an order's tax invoice. Refused when tax documents are off, the business details are
 * missing, the order is not paid or already has one (issued, issuing or waiting to be checked).
 */
export async function issueInvoice(
  db: Database,
  resolve: InvoiceResolver,
  orderId: string,
  actorUserId: string | null,
): Promise<DocumentRow> {
  const { invoicing } = await taxSettings(db);
  if (!invoicing.enabled)
    throw new InvoicingRefused(
      "Tax documents are switched off (Settings, Tax).",
    );
  let prepared: Awaited<ReturnType<typeof invoiceInput>>;
  try {
    prepared = await invoiceInput(db, orderId);
  } catch (error) {
    // Issued on its own (no one pressing a button): leave the reason where staff will see it.
    if (error instanceof InvoicingRefused && actorUserId === null)
      await recordRefusal(db, orderId, error.message);
    throw error;
  }
  const { input, order, environment, taxMinor } = prepared;
  let row: DocumentRow;
  try {
    [row] = (await db
      .insert(s.invoiceDocuments)
      .values({
        orderId,
        kind: "invoice",
        provider: "morning",
        environment,
        lang: input.lang,
        currencyCode: order.currencyCode,
        amountMinor: order.totalMinor,
        taxMinor,
        createdByUserId: actorUserId,
      })
      .returning()) as [DocumentRow];
  } catch (error) {
    if (isUniqueViolation(error))
      throw new InvoicingRefused("This order already has a tax invoice.");
    throw error;
  }
  const done = await runIssue(db, resolve, row, input);
  const entry = {
    action: `invoice.${done.status}`,
    entityType: "order",
    entityId: orderId,
    after: { document: done.id, number: done.number, error: done.error },
  };
  if (actorUserId) await auditStaff(db, { ...entry, actorUserId });
  else await auditSystem(db, entry);
  return done;
}

/** Issues the credit note for a refund the provider confirmed, linked to the order's invoice. */
export async function issueCreditNote(
  db: Database,
  resolve: InvoiceResolver,
  refundId: string,
  actorUserId: string | null,
): Promise<DocumentRow> {
  const [refund] = await db
    .select()
    .from(s.refunds)
    .where(eq(s.refunds.id, refundId));
  if (!refund || refund.status !== "succeeded")
    throw new InvoicingRefused("Only a completed refund gets a credit note.");
  const { business } = await taxSettings(db);
  if (!business?.vatRegistered)
    throw new InvoicingRefused(
      "Credit invoices are for VAT-registered businesses; record this refund in Morning.",
    );
  const [invoice] = await db
    .select()
    .from(s.invoiceDocuments)
    .where(
      and(
        eq(s.invoiceDocuments.orderId, refund.orderId),
        eq(s.invoiceDocuments.kind, "invoice"),
        eq(s.invoiceDocuments.status, "issued"),
      ),
    );
  if (!invoice?.providerDocumentId)
    throw new InvoicingRefused(
      "The order has no issued tax invoice to credit.",
    );
  const { input, order } = await invoiceInput(db, refund.orderId);
  const rateBps =
    input.lines.find((line) => line.vat !== "exempt")?.vatRateBps ?? 0;
  const vat: DocumentLine["vat"] =
    rateBps > 0 ? (order.pricesIncludeTax ? "included" : "added") : "exempt";
  const w = words[invoice.lang as "he" | "en"];
  const amountMinor = refund.amountMinor;
  const credit: DocumentInput = {
    ...input,
    kind: "credit_note",
    lang: invoice.lang as "he" | "en",
    date: storeDay(refund.completedAt ?? new Date()),
    remarks: `${w.refund} ${order.number}`,
    lines: [
      {
        description: `${w.refund} ${order.number}`,
        sku: null,
        quantity: 1,
        unitMinor:
          vat === "added"
            ? amountMinor - taxOn(amountMinor, rateBps, true)
            : amountMinor,
        vat,
        vatRateBps: rateBps,
      },
    ],
    payments: [],
    linkedDocumentId: invoice.providerDocumentId,
  };
  let row: DocumentRow;
  try {
    [row] = (await db
      .insert(s.invoiceDocuments)
      .values({
        orderId: refund.orderId,
        refundId,
        kind: "credit_note",
        provider: "morning",
        environment: invoice.environment,
        lang: credit.lang,
        currencyCode: refund.currencyCode,
        amountMinor,
        taxMinor: rateBps > 0 ? taxOn(amountMinor, rateBps, true) : 0,
        createdByUserId: actorUserId,
      })
      .returning()) as [DocumentRow];
  } catch (error) {
    if (isUniqueViolation(error))
      throw new InvoicingRefused("This refund already has a credit note.");
    throw error;
  }
  const done = await runIssue(db, resolve, row, credit);
  const entry = {
    action: `credit_note.${done.status}`,
    entityType: "order",
    entityId: refund.orderId,
    after: { document: done.id, refund: refundId, number: done.number },
  };
  if (actorUserId) await auditStaff(db, { ...entry, actorUserId });
  else await auditSystem(db, entry);
  return done;
}

/**
 * After checking in Morning: a document whose answer was lost either was issued (its number is
 * recorded) or was not (the attempt is closed, so it can be issued again).
 */
export async function settleUnknown(
  db: Database,
  documentId: string,
  outcome: { issuedNumber: string } | "not_issued",
  actorUserId: string,
): Promise<void> {
  const [row] = await db
    .select()
    .from(s.invoiceDocuments)
    .where(eq(s.invoiceDocuments.id, documentId));
  if (!row || (row.status !== "unknown" && row.status !== "issuing"))
    throw new InvoicingRefused(
      "Only a document waiting to be checked can be settled.",
    );
  if (outcome !== "not_issued" && !/^\d{1,12}$/.test(outcome.issuedNumber))
    throw new InvoicingRefused(
      "Give the document number as Morning shows it (digits).",
    );
  await db
    .update(s.invoiceDocuments)
    .set(
      outcome === "not_issued"
        ? {
            status: "failed",
            error: "Checked in Morning: not issued.",
            updatedAt: new Date(),
          }
        : {
            status: "issued",
            number: outcome.issuedNumber,
            providerDocumentId: `manual:${row.id}`,
            issuedAt: new Date(),
            error: "Number recorded by hand after checking in Morning.",
            updatedAt: new Date(),
          },
    )
    .where(eq(s.invoiceDocuments.id, documentId));
  await auditStaff(db, {
    action: "invoice.settled",
    actorUserId,
    entityType: "order",
    entityId: row.orderId,
    before: { status: row.status },
    after:
      outcome === "not_issued"
        ? { status: "failed" }
        : { number: outcome.issuedNumber },
  });
}

/**
 * The background job: invoices for orders paid since tax documents were switched on that have no
 * document yet, and credit notes for their refunds. A failed attempt is left for staff to retry.
 */
export async function issueMissingDocuments(
  db: Database,
  resolve: InvoiceResolver,
  limit = 10,
): Promise<{ issued: number; failed: number }> {
  const { invoicing } = await taxSettings(db);
  if (!invoicing.enabled || !invoicing.since) return { issued: 0, failed: 0 };
  const since = new Date(invoicing.since);
  let issued = 0;
  let failed = 0;
  const orders = await db
    .select({ id: s.orders.id })
    .from(s.orders)
    .where(
      and(
        isNotNull(s.orders.paidAt),
        gte(s.orders.paidAt, since),
        sql`NOT EXISTS (SELECT 1 FROM ${s.invoiceDocuments} d WHERE d.order_id = ${s.orders.id} AND d.kind = 'invoice')`,
      ),
    )
    .orderBy(asc(s.orders.paidAt))
    .limit(limit);
  for (const { id } of orders) {
    try {
      const row = await issueInvoice(db, resolve, id, null);
      if (row.status === "issued") issued++;
      else failed++;
    } catch (error) {
      if (!(error instanceof InvoicingRefused)) throw error;
      failed++;
    }
  }
  const refunds = await db
    .select({ id: s.refunds.id })
    .from(s.refunds)
    .innerJoin(
      s.invoiceDocuments,
      and(
        eq(s.invoiceDocuments.orderId, s.refunds.orderId),
        eq(s.invoiceDocuments.kind, "invoice"),
        eq(s.invoiceDocuments.status, "issued"),
      ),
    )
    .where(
      and(
        eq(s.refunds.status, "succeeded"),
        gte(s.refunds.completedAt, since),
        sql`NOT EXISTS (SELECT 1 FROM ${s.invoiceDocuments} c WHERE c.refund_id = ${s.refunds.id})`,
      ),
    )
    .orderBy(asc(s.refunds.completedAt))
    .limit(limit);
  for (const { id } of refunds) {
    try {
      const row = await issueCreditNote(db, resolve, id, null);
      if (row.status === "issued") issued++;
      else failed++;
    } catch (error) {
      if (!(error instanceof InvoicingRefused)) throw error;
      failed++;
    }
  }
  return { issued, failed };
}

/** For the order page: the latest document per order and refund that the customer can open. */
export async function customerDocuments(db: Database, orderId: string) {
  return db
    .select({
      kind: s.invoiceDocuments.kind,
      number: s.invoiceDocuments.number,
      documentType: s.invoiceDocuments.documentType,
      links: s.invoiceDocuments.links,
      environment: s.invoiceDocuments.environment,
      lang: s.invoiceDocuments.lang,
    })
    .from(s.invoiceDocuments)
    .where(
      and(
        eq(s.invoiceDocuments.orderId, orderId),
        eq(s.invoiceDocuments.status, "issued"),
      ),
    )
    .orderBy(asc(s.invoiceDocuments.issuedAt));
}

/** Documents waiting for someone, for the overview and the order list. */
export async function documentsNeedingCare(db: Database) {
  return db
    .select({
      id: s.invoiceDocuments.id,
      orderId: s.invoiceDocuments.orderId,
      number: s.orders.number,
      kind: s.invoiceDocuments.kind,
      status: s.invoiceDocuments.status,
      error: s.invoiceDocuments.error,
      createdAt: s.invoiceDocuments.createdAt,
    })
    .from(s.invoiceDocuments)
    .innerJoin(s.orders, eq(s.orders.id, s.invoiceDocuments.orderId))
    .where(
      and(
        inArray(s.invoiceDocuments.status, ["unknown", "failed"]),
        sql`NOT EXISTS (SELECT 1 FROM ${s.invoiceDocuments} later WHERE later.order_id = ${s.invoiceDocuments.orderId} AND later.kind = ${s.invoiceDocuments.kind} AND coalesce(later.refund_id::text, '') = coalesce(${s.invoiceDocuments.refundId}::text, '') AND later.status = 'issued')`,
      ),
    )
    .orderBy(desc(s.invoiceDocuments.createdAt))
    .limit(50);
}
