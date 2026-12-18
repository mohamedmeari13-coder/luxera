import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  Address,
  NotesPanel,
  ParcelsPanel,
  PaymentsPanel,
  PiecesPanel,
  StatusPanel,
} from "@/components/admin/OrderPanels";
import { DocumentsPanel } from "@/components/admin/DocumentsPanel";
import {
  Facts,
  NoAccess,
  PageHeader,
  Panel,
  Pill,
  orderStatusTone,
  paymentStatusTone,
  table,
} from "@/components/admin/ui";
import { buttonClasses } from "@/components/ui/Button";
import { getDb } from "@/db";
import {
  loadAdminOrder,
  paymentWords,
  showPaymentLabel,
  statusWords,
} from "@/lib/admin/orders";
import { orderDocuments } from "@/lib/invoicing/core";
import { carrierStates, shippingMode } from "@/lib/shipping/registry";
import { storeCountry, taxSettings } from "@/lib/tax/settings";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export async function generateMetadata({
  params,
}: PageProps<"/admin/orders/[number]">): Promise<Metadata> {
  const { number } = await params;
  return { title: `Order ${number.slice(0, 40)}` };
}

export default async function OrderPage({
  params,
}: PageProps<"/admin/orders/[number]">) {
  const member = await requireStaff();
  if (!can(member, "orders.view")) return <NoAccess what="orders" />;
  const { number } = await params;
  if (!/^[A-Z0-9-]{4,40}$/i.test(number)) notFound();
  const db = await getDb();
  const data = await loadAdminOrder(db, number.toUpperCase());
  if (!data) notFound();
  const { order } = data;
  const manage = can(member, "shipping.manage");
  const bookable = manage
    ? (await carrierStates(db, shippingMode())).filter(
        (state) =>
          state.enabled &&
          state.configured &&
          state.capabilities.booking === "api" &&
          state.capabilities.labels,
      )
    : [];
  const printable = order.paidAt !== null;
  const [documents, { business, invoicing }, home] = await Promise.all([
    orderDocuments(db, order.id),
    taxSettings(db),
    storeCountry(db),
  ]);
  const abroad =
    order.shippingAddress !== null &&
    order.shippingAddress.countryCode !== home;
  return (
    <>
      <PageHeader
        title={`Order ${order.number}`}
        back={{ href: "/admin/orders", label: "All orders" }}
        description={
          <span className="flex flex-wrap items-center gap-1.5">
            <Pill tone={orderStatusTone[order.status]}>
              {statusWords[order.status] ?? order.status}
            </Pill>
            {showPaymentLabel(order.paymentStatus) && (
              <Pill tone={paymentStatusTone[order.paymentStatus]}>
                {paymentWords[order.paymentStatus] ?? order.paymentStatus}
              </Pill>
            )}
            {data.money.owes && <Pill tone="garnet">Money to give back</Pill>}
            {order.isGift && <Pill tone="sapphire">Gift</Pill>}
          </span>
        }
        actions={
          printable ? (
            <>
              <Link
                href={`/admin/orders/${order.number}/invoice`}
                target="_blank"
                className={buttonClasses("outline", "sm")}
              >
                Order summary
              </Link>
              {abroad && (
                <Link
                  href={`/admin/orders/${order.number}/customs`}
                  target="_blank"
                  className={buttonClasses("outline", "sm")}
                >
                  Customs invoice
                </Link>
              )}
              <Link
                href={`/admin/orders/${order.number}/packing-slip`}
                target="_blank"
                className={buttonClasses("outline", "sm")}
              >
                Packing slip
              </Link>
            </>
          ) : null
        }
      />
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <PiecesPanel data={data} />
          <PaymentsPanel
            data={data}
            verify={can(member, "orders.edit")}
            refund={can(member, "orders.refund")}
          />
          <DocumentsPanel
            orderId={order.id}
            documents={documents}
            refunds={data.refunds}
            paid={order.paidAt !== null}
            enabled={invoicing.enabled}
            edit={can(member, "orders.edit")}
            refund={can(member, "orders.refund")}
            vatRegistered={business?.vatRegistered ?? true}
          />
          <ParcelsPanel data={data} manage={manage} bookable={bookable} />
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <StatusPanel data={data} edit={can(member, "orders.edit")} />
          <Panel title="Customer">
            <Facts
              items={[
                [
                  "Account",
                  data.customer ? (
                    can(member, "customers.view") ? (
                      <Link
                        href={`/admin/customers/${data.customer.id}`}
                        className={table.link}
                      >
                        {data.customer.name || data.customer.email}
                      </Link>
                    ) : (
                      data.customer.name || data.customer.email
                    )
                  ) : (
                    "Ordered as a guest"
                  ),
                ],
                ...(data.customer
                  ? [
                      ["Paid orders", String(data.customer.orders)] as [
                        string,
                        string,
                      ],
                    ]
                  : []),
                [
                  "Email",
                  <span key="e" className="break-all">
                    {order.email}
                  </span>,
                ],
                [
                  "Phone",
                  order.phone ? <span dir="ltr">{order.phone}</span> : "—",
                ],
                [
                  "Language",
                  { en: "English", ar: "Arabic", he: "Hebrew" }[order.locale] ??
                    order.locale,
                ],
                ["Currency", order.currencyCode],
              ]}
            />
          </Panel>
          <Panel title="Deliver to">
            <Address address={order.shippingAddress} />
            {order.incoterm && (
              <p className="text-sm text-taupe">
                {order.incoterm === "DDP"
                  ? "Duties and import taxes paid by the store (DDP)."
                  : "Duties and import taxes paid by the customer on delivery (DAP)."}
              </p>
            )}
          </Panel>
          {order.billingAddress &&
            JSON.stringify(order.billingAddress) !==
              JSON.stringify(order.shippingAddress) && (
              <Panel title="Billing address">
                <Address address={order.billingAddress} />
              </Panel>
            )}
          {(order.customerNote || order.giftMessage) && (
            <Panel title="From the customer">
              {order.customerNote && (
                <p className="text-[0.9375rem] whitespace-pre-line" dir="auto">
                  {order.customerNote}
                </p>
              )}
              {order.giftMessage && (
                <p className="text-[0.9375rem] whitespace-pre-line" dir="auto">
                  <span className="block text-sm text-taupe">Gift message</span>
                  {order.giftMessage}
                </p>
              )}
            </Panel>
          )}
          <NotesPanel data={data} />
        </div>
      </div>
    </>
  );
}
