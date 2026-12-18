import Link from "next/link";
import {
  issueCreditAction,
  issueInvoiceAction,
  settleDocumentAction,
} from "@/app/admin/actions/documents";
import { AdminForm, Input, Select } from "@/components/admin/forms";
import {
  Panel,
  Pill,
  dateTime,
  table,
  type PillTone,
} from "@/components/admin/ui";
import type * as s from "@/db/schema";
import { money } from "@/lib/admin/format";

type DocumentRow = typeof s.invoiceDocuments.$inferSelect;
type Refund = {
  id: string;
  amountMinor: number;
  currencyCode: string;
  status: string;
};

const typeNames: Record<number, string> = {
  305: "Tax invoice",
  320: "Tax invoice and receipt",
  330: "Credit invoice",
  400: "Receipt",
};

const statusPill: Record<DocumentRow["status"], [PillTone, string]> = {
  issuing: ["topaz", "Being issued"],
  issued: ["emerald", "Issued"],
  failed: ["neutral", "Not issued"],
  unknown: ["garnet", "Check in Morning"],
};

/**
 * The order's tax documents from Morning: what was issued (with Morning's own links), what failed
 * and why, and documents whose answer was lost, which staff settle after looking in Morning.
 */
export function DocumentsPanel({
  orderId,
  documents,
  refunds,
  paid,
  enabled,
  edit,
  refund,
  vatRegistered,
}: {
  orderId: string;
  documents: DocumentRow[];
  refunds: Refund[];
  paid: boolean;
  enabled: boolean;
  edit: boolean;
  refund: boolean;
  vatRegistered: boolean;
}) {
  const invoiceOpen = documents.some(
    (doc) => doc.kind === "invoice" && doc.status !== "failed",
  );
  const invoiceIssued = documents.some(
    (doc) => doc.kind === "invoice" && doc.status === "issued",
  );
  const creditable = refunds.filter(
    (row) =>
      row.status === "succeeded" &&
      !documents.some(
        (doc) => doc.refundId === row.id && doc.status !== "failed",
      ),
  );
  if (!enabled && documents.length === 0)
    return (
      <Panel title="Tax documents" id="documents">
        <p className="text-[0.9375rem] text-taupe">
          Tax documents are switched off, so none is issued for orders. They are
          set up on the{" "}
          <Link href="/admin/settings/tax#documents" className={table.link}>
            Tax
          </Link>{" "}
          page.
        </p>
      </Panel>
    );
  return (
    <Panel
      title="Tax documents"
      id="documents"
      description="Issued by Morning. Morning keeps the documents; the links open them there."
    >
      {documents.length === 0 ? (
        <p className="text-[0.9375rem] text-taupe">
          {paid
            ? "None yet. The background job issues it within a few minutes, or issue it now."
            : "Issued once the order is paid."}
        </p>
      ) : (
        <ul className="flex flex-col border border-line">
          {documents.map((doc) => {
            const [tone, words] = statusPill[doc.status];
            const link = doc.links?.origin ?? doc.links?.he ?? doc.links?.en;
            return (
              <li
                key={doc.id}
                className="flex flex-col gap-2 border-b border-line p-3 last:border-b-0"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">
                      {doc.documentType
                        ? typeNames[doc.documentType]
                        : doc.kind === "credit_note"
                          ? "Credit invoice"
                          : vatRegistered
                            ? "Tax invoice and receipt"
                            : "Receipt"}
                      {doc.number ? ` ${doc.number}` : ""}
                    </span>
                    <Pill tone={tone}>{words}</Pill>
                    {doc.environment === "test" && <Pill>Test</Pill>}
                  </span>
                  <span className="text-sm tabular-nums text-taupe">
                    {money(doc.amountMinor, doc.currencyCode)}
                  </span>
                </div>
                <p className="text-sm text-taupe">
                  {dateTime.format(doc.issuedAt ?? doc.createdAt)},{" "}
                  {doc.lang === "he" ? "Hebrew" : "English"}
                  {doc.error ? `. ${doc.error}` : ""}
                </p>
                {link && (
                  <a
                    href={link}
                    target="_blank"
                    rel="noreferrer"
                    className={`${table.link} w-fit text-sm`}
                  >
                    Open in Morning
                  </a>
                )}
                {(doc.status === "unknown" || doc.status === "issuing") &&
                  edit && (
                    <AdminForm
                      action={settleDocumentAction.bind(null, doc.id)}
                      submit="Record"
                      variant="outline"
                      inline
                    >
                      <Select
                        label="In Morning, this document"
                        name="found"
                        defaultValue="issued"
                        options={[
                          { value: "issued", label: "was issued, number:" },
                          { value: "not_issued", label: "was not issued" },
                        ]}
                        className="w-56"
                      />
                      <Input
                        label="Number"
                        name="number"
                        inputMode="numeric"
                        className="w-32"
                        dir="ltr"
                      />
                    </AdminForm>
                  )}
              </li>
            );
          })}
        </ul>
      )}
      {enabled && paid && !invoiceOpen && edit && (
        <AdminForm
          action={issueInvoiceAction.bind(null, orderId)}
          submit={
            documents.some((doc) => doc.kind === "invoice")
              ? "Try again"
              : "Issue now"
          }
          variant="outline"
          confirm="Morning issues the tax document now. It cannot be deleted afterwards, only cancelled with a credit invoice."
        />
      )}
      {enabled &&
        invoiceIssued &&
        vatRegistered &&
        refund &&
        creditable.map((row) => (
          <AdminForm
            key={row.id}
            action={issueCreditAction.bind(null, row.id)}
            submit={`Issue credit invoice for ${money(row.amountMinor, row.currencyCode)}`}
            variant="outline"
            confirm="Morning issues a credit invoice for this refund, linked to the order's invoice."
          />
        ))}
    </Panel>
  );
}
