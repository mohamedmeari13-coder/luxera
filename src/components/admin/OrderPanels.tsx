import Image from "next/image";
import {
  bookParcelAction,
  cancelOrderAction,
  cancelParcelAction,
  markParcelAction,
  orderNoteAction,
  orderStatusAction,
  recordParcelAction,
  refundAction,
  refundDoneAction,
  trackParcelAction,
  verifyPaymentAction,
} from "@/app/admin/actions/orders";
import { AdminForm, Input, Select, TextArea } from "@/components/admin/forms";
import {
  Empty,
  Facts,
  Panel,
  Pill,
  countryName,
  dateTime,
  table,
} from "@/components/admin/ui";
import type { AddressSnapshot } from "@/db/schema/commerce";
import { carrierCodes } from "@/db/schema/shipping";
import { money, providerName, words } from "@/lib/admin/format";
import {
  fulfilmentWords,
  nextSteps,
  paymentWords,
  statusWords,
  type AdminOrder,
} from "@/lib/admin/orders";
import { moneyInput } from "@/lib/admin/parse";
import { imageSrc } from "@/lib/catalog/shared";
import { cn } from "@/lib/cn";
import {
  cancellableStatuses,
  carrierCapabilities,
  isCarrierCode,
  trackingLink,
} from "@/lib/shipping/capabilities";
import type { CarrierState } from "@/lib/shipping/registry";
import { partLabel } from "@/lib/tax/engine";

export function Address({ address }: { address: AddressSnapshot | null }) {
  if (!address) return <span className="text-taupe">—</span>;
  return (
    <address className="not-italic" dir="auto">
      {address.fullName}
      {address.company && <span className="block">{address.company}</span>}
      <span className="block">{address.line1}</span>
      {address.line2 && <span className="block">{address.line2}</span>}
      <span className="block">
        {[address.postalCode, address.city].filter(Boolean).join(" ")}
        {address.region ? `, ${address.region}` : ""}
      </span>
      <span className="block">{countryName(address.countryCode)}</span>
      {address.phone && (
        <span className="block" dir="ltr">
          {address.phone}
        </span>
      )}
    </address>
  );
}

/** "VAT 18%, Import VAT 21%": the rules the order's tax came from. */
function taxNames(order: AdminOrder["order"]): string {
  const parts = order.taxBreakdown ?? [];
  return parts.length
    ? parts
        .map((part) =>
          partLabel(
            { name: part.name ?? { en: "Tax" }, rateBps: part.rateBps },
            "en",
            "Tax",
          ),
        )
        .join(", ")
    : "Tax";
}

export function PiecesPanel({ data }: { data: AdminOrder }) {
  const { order } = data;
  const c = order.currencyCode;
  const lines: Array<[string, number]> = [
    ["Pieces", order.subtotalMinor],
    ...(order.discountMinor - order.pointsValueMinor > 0
      ? [
          [
            `Discount code ${order.couponCode ?? ""}`.trim(),
            -(order.discountMinor - order.pointsValueMinor),
          ] as [string, number],
        ]
      : []),
    ...(order.pointsValueMinor
      ? [
          [`Points (${order.pointsUsed})`, -order.pointsValueMinor] as [
            string,
            number,
          ],
        ]
      : []),
    [
      order.shippingDiscountMinor
        ? `Delivery (free with ${order.couponCode ?? "a code"}, was ${money(order.shippingDiscountMinor, c)})`
        : "Delivery",
      order.shippingMinor,
    ],
    ...(order.taxMinor && !order.pricesIncludeTax
      ? [[`Tax (${taxNames(order)})`, order.taxMinor] as [string, number]]
      : []),
    ...(order.dutyMinor
      ? [["Duties", order.dutyMinor] as [string, number]]
      : []),
  ];
  return (
    <Panel title="Pieces">
      <div className={table.wrap}>
        <table className={table.table}>
          <thead className={table.head}>
            <tr>
              <th className={table.th}>
                <span className="sr-only">Photo</span>
              </th>
              <th className={table.th}>Piece</th>
              <th className={cn(table.th, "text-right")}>Price</th>
              <th className={cn(table.th, "text-right")}>Qty</th>
              <th className={cn(table.th, "text-right")}>Total</th>
            </tr>
          </thead>
          <tbody>
            {order.items.map((item) => (
              <tr key={item.id} className={table.row}>
                <td className="w-14 py-2 ps-4">
                  {item.imageKey ? (
                    <Image
                      src={imageSrc(item.imageKey)}
                      alt=""
                      width={40}
                      height={50}
                      className="h-12.5 w-10 bg-sand object-cover"
                    />
                  ) : (
                    <span className="block h-12.5 w-10 bg-sand/60" />
                  )}
                </td>
                <td className={table.td}>
                  <span dir="auto">{item.title}</span>
                  <span className="block text-sm text-taupe">
                    {item.sku}
                    {item.variantTitle && (
                      <span dir="auto">, {item.variantTitle}</span>
                    )}
                    {item.fulfilledQuantity > 0 &&
                      `, ${item.fulfilledQuantity} sent`}
                    {item.returnedQuantity > 0 &&
                      `, ${item.returnedQuantity} returned`}
                  </span>
                </td>
                <td className={table.num}>{money(item.unitPriceMinor, c)}</td>
                <td className={table.num}>{item.quantity}</td>
                <td className={table.num}>
                  {money(item.unitPriceMinor * item.quantity, c)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="ms-auto grid w-full max-w-80 grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 text-[0.9375rem]">
        {lines.map(([label, amount]) => (
          <div key={label} className="contents">
            <dt className="text-taupe">{label}</dt>
            <dd className="text-right tabular-nums">{money(amount, c)}</dd>
          </div>
        ))}
        <dt className="border-t border-line pt-1.5 font-medium">Total</dt>
        <dd className="border-t border-line pt-1.5 text-right font-medium tabular-nums">
          {money(order.totalMinor, c)}
        </dd>
        {order.taxMinor > 0 && order.pricesIncludeTax && (
          <>
            <dt className="text-sm text-taupe">
              Tax included ({taxNames(order)})
            </dt>
            <dd className="text-right text-sm text-taupe tabular-nums">
              {money(order.taxMinor, c)}
            </dd>
          </>
        )}
        {c !== order.baseCurrencyCode && order.baseTotalMinor !== null && (
          <>
            <dt className="text-sm text-taupe">In {order.baseCurrencyCode}</dt>
            <dd className="text-right text-sm text-taupe tabular-nums">
              {money(order.baseTotalMinor, order.baseCurrencyCode)}
            </dd>
          </>
        )}
      </dl>
    </Panel>
  );
}

export function StatusPanel({
  data,
  edit,
}: {
  data: AdminOrder;
  edit: boolean;
}) {
  const { order } = data;
  const steps = nextSteps(order.status);
  const outbound = data.parcels.some((parcel) => !parcel.isReturn);
  const cancellable =
    order.status === "pending_payment" ||
    (["paid", "processing", "ready_to_ship"].includes(order.status) &&
      !outbound);
  return (
    <Panel title="Status">
      <Facts
        items={[
          ["Order", statusWords[order.status] ?? order.status],
          ["Payment", paymentWords[order.paymentStatus] ?? order.paymentStatus],
          [
            "Pieces sent",
            fulfilmentWords[order.fulfillmentStatus] ?? order.fulfillmentStatus,
          ],
          ["Placed", dateTime.format(order.placedAt)],
          ...(order.paidAt
            ? [["Paid", dateTime.format(order.paidAt)] as [string, string]]
            : []),
          ...(order.shippedAt
            ? [["Sent", dateTime.format(order.shippedAt)] as [string, string]]
            : []),
          ...(order.deliveredAt
            ? [
                ["Delivered", dateTime.format(order.deliveredAt)] as [
                  string,
                  string,
                ],
              ]
            : []),
          ...(order.cancelledAt
            ? [
                [
                  order.status === "cancelled" ? "Cancelled" : "Closed",
                  `${dateTime.format(order.cancelledAt)}: ${order.cancelReason ?? ""}`,
                ] as [string, string],
              ]
            : []),
          ...(order.status === "pending_payment" && order.paymentExpiresAt
            ? [
                ["Pay by", dateTime.format(order.paymentExpiresAt)] as [
                  string,
                  string,
                ],
              ]
            : []),
        ]}
      />
      {edit && steps.length > 0 && (
        <div className="flex flex-wrap gap-3">
          {steps.map((step) => (
            <AdminForm
              key={step}
              action={orderStatusAction.bind(null, order.id, step)}
              submit={`Mark ${statusWords[step]?.toLowerCase()}`}
              variant={
                step === "processing" && order.status === "ready_to_ship"
                  ? "outline"
                  : "solid"
              }
              inline
            />
          ))}
        </div>
      )}
      {edit && cancellable && (
        <details className="group border-t border-line pt-4">
          <summary className="cursor-pointer text-[0.9375rem] text-garnet">
            Cancel this order
          </summary>
          <div className="mt-3 flex flex-col gap-2">
            <p className="text-sm text-taupe">
              {order.status === "pending_payment"
                ? "Its payment page is closed and the held pieces go back on sale."
                : "The pieces go back in stock. The payment is not refunded by this: refund it below afterwards."}
            </p>
            <AdminForm
              action={cancelOrderAction.bind(null, order.id)}
              submit="Cancel order"
              variant="outline"
              confirm="Cancel this order?"
            >
              <Input label="Why" name="reason" maxLength={300} required />
            </AdminForm>
          </div>
        </details>
      )}
    </Panel>
  );
}

const eventWords: Record<string, string> = {
  created: "Payment page opened",
  captured: "Paid",
  authorized: "Authorised",
  failed: "Failed",
  cancelled: "Cancelled",
  superseded: "Closed: a newer payment page replaced it",
  expired: "Not paid in time",
  duplicate_capture: "Paid twice: give one payment back",
  captured_after_cancel: "Paid after the order was closed: give it back",
  order_revived: "Paid late, order reopened",
  refund_failed: "Refund refused by the provider",
  refunded: "Refunded in full",
  partially_refunded: "Partly refunded",
};

export function PaymentsPanel({
  data,
  verify,
  refund,
}: {
  data: AdminOrder;
  verify: boolean;
  refund: boolean;
}) {
  const { order, payments, refunds, events } = data;
  const open = payments.some((p) =>
    ["created", "pending", "requires_action"].includes(p.status),
  );
  return (
    <Panel
      title="Payments"
      id="payments"
      description="Each try at the payment page, as the provider reported it. Card numbers are never stored: only the brand and last four digits."
    >
      {data.money.owes && (
        <p className="border-s-2 border-garnet bg-garnet-wash px-4 py-3 text-[0.9375rem]">
          Money to give back:{" "}
          {order.status === "cancelled"
            ? "the order is cancelled but its payment has not been refunded in full."
            : data.duplicateCaptures.length
              ? "the customer paid more than once."
              : "a refund is waiting to be finished."}
        </p>
      )}
      {payments.length === 0 ? (
        <Empty>The customer has not opened a payment page yet.</Empty>
      ) : (
        <ul className="flex flex-col border border-line">
          {payments.map((payment) => {
            const waiting = refunds
              .filter(
                (r) =>
                  r.paymentId === payment.id &&
                  ["requested", "pending"].includes(r.status),
              )
              .reduce((sum, r) => sum + r.amountMinor, 0);
            const room =
              payment.capturedMinor - payment.refundedMinor - waiting;
            const taken = ["captured", "partially_refunded"].includes(
              payment.status,
            );
            const theirs = refunds.filter((r) => r.paymentId === payment.id);
            const history = events.filter((e) => e.paymentId === payment.id);
            const suggest =
              order.status === "cancelled" ||
              history.some((e) =>
                ["duplicate_capture", "captured_after_cancel"].includes(e.type),
              );
            return (
              <li
                key={payment.id}
                className="flex flex-col gap-3 border-b border-line p-4 last:border-b-0"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-2 font-medium">
                      {providerName(payment.provider)}
                      {payment.environment === "test" && (
                        <Pill tone="sapphire">Test payment</Pill>
                      )}
                      <Pill
                        tone={
                          payment.status === "captured"
                            ? "emerald"
                            : ["refunded", "partially_refunded"].includes(
                                  payment.status,
                                )
                              ? "garnet"
                              : "neutral"
                        }
                      >
                        {words(
                          payment.status === "captured"
                            ? "paid"
                            : payment.status,
                        )}
                      </Pill>
                    </span>
                    <span className="text-sm text-taupe">
                      {dateTime.format(payment.createdAt)}
                      {payment.cardBrand && `, ${words(payment.cardBrand)}`}
                      {payment.cardLast4 && ` ending ${payment.cardLast4}`}
                      {payment.method &&
                        !payment.cardBrand &&
                        `, ${words(payment.method)}`}
                      {payment.installments && payment.installments > 1
                        ? `, ${payment.installments} instalments`
                        : ""}
                    </span>
                    {payment.failureMessage && (
                      <span className="text-sm text-taupe">
                        Provider said: {payment.failureMessage}
                      </span>
                    )}
                  </div>
                  <dl className="flex gap-6 text-right text-sm">
                    <div>
                      <dt className="text-taupe">Amount</dt>
                      <dd className="tabular-nums">
                        {money(payment.amountMinor, payment.currencyCode)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-taupe">Taken</dt>
                      <dd className="tabular-nums">
                        {money(payment.capturedMinor, payment.currencyCode)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-taupe">Refunded</dt>
                      <dd className="tabular-nums">
                        {money(payment.refundedMinor, payment.currencyCode)}
                      </dd>
                    </div>
                  </dl>
                </div>
                {theirs.length > 0 && (
                  <ul className="flex flex-col gap-2 text-[0.9375rem]">
                    {theirs.map((r) => (
                      <li
                        key={r.id}
                        className="flex flex-wrap items-center gap-x-3 gap-y-1"
                      >
                        <span className="tabular-nums">
                          Refund {money(r.amountMinor, r.currencyCode)}
                        </span>
                        <Pill
                          tone={
                            r.status === "succeeded"
                              ? "emerald"
                              : r.status === "failed"
                                ? "garnet"
                                : "topaz"
                          }
                        >
                          {r.status === "requested"
                            ? "To make in the back office"
                            : r.status === "pending"
                              ? "Waiting for the provider"
                              : words(r.status)}
                        </Pill>
                        <span className="text-sm text-taupe">
                          {dateTime.format(r.createdAt)}
                          {r.actor && `, by ${r.actor}`}: {r.reason}
                          {r.status === "failed" &&
                            r.failureMessage &&
                            ` (${r.failureMessage})`}
                        </span>
                        {refund && r.status === "requested" && (
                          <AdminForm
                            action={refundDoneAction.bind(null, r.id)}
                            submit="Mark refunded"
                            variant="outline"
                            confirm={`Confirm you refunded ${money(r.amountMinor, r.currencyCode)} in ${providerName(payment.provider)}'s back office?`}
                            inline
                          />
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {refund && taken && room > 0 && (
                  <details className="border-t border-line pt-3" open={suggest}>
                    <summary className="cursor-pointer text-[0.9375rem]">
                      Refund up to {money(room, payment.currencyCode)}
                    </summary>
                    <div className="mt-3">
                      <AdminForm
                        action={refundAction.bind(null, payment.id)}
                        submit="Refund"
                        confirm="Send this refund? Money cannot be taken back once refunded."
                        inline
                      >
                        <Input
                          label={`Amount (${payment.currencyCode})`}
                          name="amount"
                          inputMode="decimal"
                          defaultValue={
                            suggest
                              ? moneyInput(room, payment.currencyCode)
                              : ""
                          }
                          className="w-36"
                          required
                        />
                        <Input
                          label="Why"
                          name="reason"
                          maxLength={300}
                          className="min-w-56 flex-1"
                          required
                        />
                      </AdminForm>
                    </div>
                  </details>
                )}
                {history.length > 0 && (
                  <details className="text-sm">
                    <summary className="cursor-pointer text-taupe">
                      History ({history.length})
                    </summary>
                    <ol className="mt-2 flex flex-col gap-1">
                      {history.map((event) => (
                        <li key={event.id} className="flex flex-wrap gap-x-3">
                          <span className="tabular-nums text-taupe">
                            {dateTime.format(event.createdAt)}
                          </span>
                          <span>
                            {eventWords[event.type] ?? words(event.type)}
                            {event.amountMinor !== null &&
                              ` ${money(event.amountMinor, payment.currencyCode)}`}
                            <span className="text-taupe">
                              {" "}
                              (
                              {event.actor ??
                                words(event.source)
                                  .toLowerCase()
                                  .replace(
                                    "provider query",
                                    "asked the provider",
                                  )}
                              )
                            </span>
                          </span>
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {verify && open && (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-taupe">
            A payment page is still open. If the customer says they paid, ask
            the provider: only its answer marks the order paid.
          </p>
          <AdminForm
            action={verifyPaymentAction.bind(null, order.id)}
            submit="Ask the provider"
            variant="outline"
          />
        </div>
      )}
    </Panel>
  );
}

const parcelWords: Record<string, string> = {
  pending: "Being booked",
  label_created: "Label ready",
  registered: "Booked",
  in_transit: "With the carrier",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  exception: "Problem reported",
  returned_to_sender: "Coming back",
  cancelled: "Cancelled",
};

export function ParcelsPanel({
  data,
  manage,
  bookable,
}: {
  data: AdminOrder;
  manage: boolean;
  bookable: CarrierState[];
}) {
  const { order, parcels, documents } = data;
  const method = order.shippingMethod;
  const sendable = ["paid", "processing", "ready_to_ship"].includes(
    order.status,
  );
  const returnable =
    order.paidAt !== null &&
    ["shipped", "delivered", "completed"].includes(order.status);
  const directions = [
    ...(sendable ? [{ value: "outbound", label: "To the customer" }] : []),
    ...(returnable
      ? [{ value: "return", label: "Coming back from the customer" }]
      : []),
  ];
  const chosen =
    method?.carrierCode && isCarrierCode(method.carrierCode)
      ? method.carrierCode
      : null;
  const booking = bookable.filter(
    (state) => sendable || (returnable && state.capabilities.returns),
  );
  return (
    <Panel
      title="Parcels"
      id="parcels"
      description={
        method ? (
          <>
            The customer chose <span dir="auto">{method.label}</span>
            {method.rateSource === "carrier"
              ? " (the carrier's own price)"
              : " (the store's own rate)"}
            {method.estimateFrom && method.estimateTo
              ? `, the carrier said ${method.estimateFrom} to ${method.estimateTo}`
              : method.minDays != null && method.maxDays != null
                ? `, ${method.minDays} to ${method.maxDays} working days`
                : ""}
            .
          </>
        ) : undefined
      }
    >
      {parcels.length === 0 ? (
        <Empty>
          {sendable
            ? "No parcel yet. Book it with a connected carrier, or book it in the carrier's own system and record the tracking number here."
            : "No parcels."}
        </Empty>
      ) : (
        <ul className="flex flex-col border border-line">
          {parcels.map((parcel) => {
            const code = isCarrierCode(parcel.carrierCode)
              ? parcel.carrierCode
              : null;
            const capabilities = code ? carrierCapabilities[code] : null;
            const link =
              code && parcel.trackingNumber
                ? trackingLink(code, parcel.trackingNumber)
                : null;
            const files = documents.filter(
              (doc) => doc.shipmentId === parcel.id,
            );
            const moving = ![
              "delivered",
              "cancelled",
              "returned_to_sender",
            ].includes(parcel.status);
            return (
              <li
                key={parcel.id}
                className="flex flex-col gap-3 border-b border-line p-4 last:border-b-0"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-2 font-medium">
                      {parcel.isReturn && "Return with "}
                      {capabilities?.name ?? parcel.carrierCode}
                      {parcel.environment === "test" && (
                        <Pill tone="sapphire">Test</Pill>
                      )}
                      <Pill
                        tone={
                          parcel.status === "delivered"
                            ? "emerald"
                            : parcel.status === "exception"
                              ? "garnet"
                              : "sapphire"
                        }
                      >
                        {parcelWords[parcel.status] ?? words(parcel.status)}
                      </Pill>
                    </span>
                    <span className="text-sm text-taupe">
                      {parcel.trackingNumber ?? "No tracking number yet"}
                      {link && (
                        <>
                          {", "}
                          <a
                            href={link.url}
                            target="_blank"
                            rel="noreferrer"
                            className={table.link}
                          >
                            {link.direct
                              ? "track it"
                              : `${capabilities?.name} site`}
                          </a>
                        </>
                      )}
                      {parcel.bookedVia === "manual" &&
                        ", booked in the carrier's own system"}
                    </span>
                    {(parcel.carrierEstimateFrom ||
                      parcel.carrierEstimateTo) && (
                      <span className="text-sm text-taupe">
                        Carrier expects it {parcel.carrierEstimateFrom ?? ""}
                        {parcel.carrierEstimateTo &&
                        parcel.carrierEstimateTo !== parcel.carrierEstimateFrom
                          ? ` to ${parcel.carrierEstimateTo}`
                          : ""}
                      </span>
                    )}
                  </div>
                  {files.length > 0 && (
                    <span className="flex flex-wrap gap-3 text-sm">
                      {files.map((file) => (
                        <a
                          key={file.id}
                          href={`/admin/labels/${file.id}`}
                          className={table.link}
                        >
                          Download{" "}
                          {file.kind === "label" ? "label" : "customs papers"}
                        </a>
                      ))}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-3">
                  {capabilities?.tracking && moving && (
                    <AdminForm
                      action={trackParcelAction.bind(null, parcel.id)}
                      submit="Ask the carrier"
                      variant="outline"
                      inline
                    />
                  )}
                  {manage &&
                    capabilities &&
                    !capabilities.tracking &&
                    moving && (
                      <>
                        {["pending", "label_created", "registered"].includes(
                          parcel.status,
                        ) && (
                          <AdminForm
                            action={markParcelAction.bind(
                              null,
                              parcel.id,
                              "in_transit",
                            )}
                            submit="Handed to the carrier"
                            variant="outline"
                            inline
                          />
                        )}
                        <AdminForm
                          action={markParcelAction.bind(
                            null,
                            parcel.id,
                            "delivered",
                          )}
                          submit="Mark delivered"
                          variant="outline"
                          confirm={
                            parcel.isReturn
                              ? "The parcel came back to the store?"
                              : "The customer has the parcel? They get an email saying it arrived."
                          }
                          inline
                        />
                      </>
                    )}
                  {manage && cancellableStatuses.includes(parcel.status) && (
                    <AdminForm
                      action={cancelParcelAction.bind(null, parcel.id)}
                      submit="Cancel parcel"
                      variant="outline"
                      confirm={
                        parcel.bookedVia === "api" && capabilities?.cancellation
                          ? "Cancel this parcel and void its label with the carrier?"
                          : "Cancel this parcel here? Also cancel it in the carrier's own system."
                      }
                      inline
                    />
                  )}
                </div>
                {parcel.events.length > 0 && (
                  <details className="text-sm">
                    <summary className="cursor-pointer text-taupe">
                      Tracking ({parcel.events.length})
                    </summary>
                    <ol className="mt-2 flex flex-col gap-1">
                      {parcel.events.map((event) => (
                        <li key={event.id} className="flex flex-wrap gap-x-3">
                          <span className="tabular-nums text-taupe">
                            {dateTime.format(event.occurredAt)}
                          </span>
                          <span>
                            {event.description ?? parcelWords[event.status]}
                            {event.location && (
                              <span className="text-taupe">
                                {" "}
                                ({event.location})
                              </span>
                            )}
                          </span>
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {data.cancelledParcels > 0 && (
        <p className="text-sm text-taupe">
          {data.cancelledParcels} cancelled{" "}
          {data.cancelledParcels === 1 ? "parcel is" : "parcels are"} not shown.
        </p>
      )}
      {manage && directions.length > 0 && (
        <div className="grid gap-6 border-t border-line pt-5 lg:grid-cols-2">
          <div className="flex flex-col gap-3">
            <h3 className="text-lg">Book with a carrier</h3>
            {booking.length === 0 ? (
              <p className="text-sm text-taupe">
                No carrier that makes labels is connected. Carriers are switched
                on in Settings, Shipping; their keys go in the server settings.
              </p>
            ) : (
              <AdminForm
                action={bookParcelAction.bind(null, order.id)}
                submit="Book and make the label"
              >
                <Select
                  label="Carrier"
                  name="carrier"
                  defaultValue={
                    chosen && booking.some((b) => b.code === chosen)
                      ? chosen
                      : booking[0]!.code
                  }
                  options={booking.map((state) => ({
                    value: state.code,
                    label: state.capabilities.name,
                  }))}
                />
                <Select
                  label="Direction"
                  name="direction"
                  options={directions}
                />
              </AdminForm>
            )}
          </div>
          <div className="flex flex-col gap-3">
            <h3 className="text-lg">Booked in the carrier&apos;s own system</h3>
            <AdminForm
              action={recordParcelAction.bind(null, order.id)}
              submit="Record parcel"
              resetOnDone
            >
              <Select
                label="Carrier"
                name="carrier"
                defaultValue={chosen ?? "hfd"}
                options={carrierCodes.map((code) => ({
                  value: code,
                  label: carrierCapabilities[code].name,
                }))}
              />
              <Input
                label="Tracking number"
                name="tracking"
                maxLength={40}
                spellCheck={false}
                required
              />
              <Select label="Direction" name="direction" options={directions} />
            </AdminForm>
          </div>
        </div>
      )}
    </Panel>
  );
}

export function NotesPanel({ data }: { data: AdminOrder }) {
  return (
    <Panel
      title="Notes"
      description="For staff only. The customer never sees them."
    >
      <AdminForm
        action={orderNoteAction.bind(null, data.order.id)}
        submit="Add note"
        resetOnDone
      >
        <TextArea label="Note" name="body" rows={3} maxLength={2000} required />
      </AdminForm>
      {data.notes.length > 0 && (
        <ol className="flex flex-col gap-3 border-t border-line pt-4">
          {data.notes.map((note) => (
            <li key={note.id} className="flex flex-col gap-0.5">
              <span className="text-sm text-taupe">
                {note.author ?? "Former staff"},{" "}
                {dateTime.format(note.createdAt)}
              </span>
              <p className="text-[0.9375rem] whitespace-pre-line" dir="auto">
                {note.body}
              </p>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}
