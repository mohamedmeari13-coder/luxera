import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  customerNoteAction,
  customerStatusAction,
  eraseCustomerAction,
} from "@/app/admin/actions/customers";
import { AdminForm, Input, TextArea } from "@/components/admin/forms";
import {
  Empty,
  Facts,
  NoAccess,
  PageHeader,
  Panel,
  Pill,
  countryName,
  dateOnly,
  dateTime,
  orderStatusTone,
  table,
} from "@/components/admin/ui";
import { PointsAdjustForm } from "@/components/admin/RewardForms";
import { getDb } from "@/db";
import { customerProfiles } from "@/db/schema";
import { ordersOnTheirWay } from "@/lib/account/deletion";
import { loadCustomer } from "@/lib/admin/customers";
import { money } from "@/lib/admin/format";
import { statusWords } from "@/lib/admin/orders";
import { cn } from "@/lib/cn";
import { pointsHistory, referralCounts } from "@/lib/marketing/loyalty";
import { baseCurrency } from "@/lib/money/currencies";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Customer" };

const languages: Record<string, string> = {
  en: "English",
  ar: "Arabic",
  he: "Hebrew",
};

const pointReasons: Record<string, string> = {
  order_earned: "Earned on order",
  order_spent: "Spent on order",
  spend_returned: "Returned from order",
  refund_reversed: "Taken back after a refund on order",
  referral_reward: "For inviting a friend",
  referral_welcome: "Welcome gift (joined through a friend)",
  staff_adjustment: "Changed by staff",
};

export default async function CustomerPage({
  params,
}: PageProps<"/admin/customers/[id]">) {
  const member = await requireStaff();
  if (!can(member, "customers.view")) return <NoAccess what="customers" />;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = await getDb();
  const data = await loadCustomer(db, id);
  if (!data) notFound();
  const marketing = can(member, "marketing.manage");
  const [points, history, referrals] = await Promise.all([
    db
      .select({
        balance: customerProfiles.loyaltyPoints,
        referredBy: customerProfiles.referredByUserId,
      })
      .from(customerProfiles)
      .where(eq(customerProfiles.userId, id))
      .then((rows) => rows[0] ?? { balance: 0, referredBy: null }),
    pointsHistory(db, id, 10),
    referralCounts(db, id),
  ]);
  const { user } = data;
  const waitingOrders =
    user.status === "deletion_requested"
      ? await ordersOnTheirWay(db, user.id)
      : [];
  const seeOrders = can(member, "orders.view");
  const edit = can(member, "customers.edit");
  const erased = user.status === "deleted";
  const open = user.status === "active" || user.status === "suspended";
  return (
    <>
      <PageHeader
        title={
          user.status === "deleted"
            ? "Deleted customer"
            : user.name || user.email
        }
        back={{ href: "/admin/customers", label: "All customers" }}
        description={
          <span className="flex flex-wrap items-center gap-1.5">
            {user.status === "active" ? (
              <Pill tone="emerald">Account open</Pill>
            ) : user.status === "suspended" ? (
              <Pill tone="garnet">Suspended</Pill>
            ) : user.status === "deleted" ? (
              <Pill>Deleted</Pill>
            ) : (
              <Pill tone="topaz">Asked to be deleted</Pill>
            )}
            {!erased && !user.emailVerified && <Pill>Email not confirmed</Pill>}
          </span>
        }
      />
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <Panel
            title="Orders"
            description="Unpaid tries that went nowhere are left out."
          >
            {data.orders.length === 0 ? (
              <Empty>No orders yet.</Empty>
            ) : (
              <div className={table.wrap}>
                <table className={table.table}>
                  <thead className={table.head}>
                    <tr>
                      <th className={table.th}>Order</th>
                      <th className={table.th}>Placed</th>
                      <th className={table.th}>Status</th>
                      <th className={cn(table.th, "text-right")}>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.orders.map((order) => (
                      <tr key={order.id} className={table.row}>
                        <td className={table.td}>
                          {seeOrders ? (
                            <Link
                              href={`/admin/orders/${order.number}`}
                              className={table.link}
                            >
                              {order.number}
                            </Link>
                          ) : (
                            order.number
                          )}
                        </td>
                        <td className={cn(table.td, "whitespace-nowrap")}>
                          {dateTime.format(order.placedAt)}
                        </td>
                        <td className={table.td}>
                          <Pill tone={orderStatusTone[order.status]}>
                            {statusWords[order.status] ?? order.status}
                          </Pill>
                        </td>
                        <td className={table.num}>
                          {money(order.totalMinor, order.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
          <Panel title="Saved addresses">
            {data.addresses.length === 0 ? (
              <Empty>None saved.</Empty>
            ) : (
              <ul className="grid gap-4 sm:grid-cols-2">
                {data.addresses.map((address) => (
                  <li
                    key={address.id}
                    className="border border-line p-4 text-[0.9375rem]"
                    dir="auto"
                  >
                    {address.fullName}
                    <span className="block">{address.line1}</span>
                    {address.line2 && (
                      <span className="block">{address.line2}</span>
                    )}
                    <span className="block">
                      {[address.postalCode, address.city]
                        .filter(Boolean)
                        .join(" ")}
                    </span>
                    <span className="block">
                      {countryName(address.countryCode)}
                    </span>
                    {(address.isDefaultShipping ||
                      address.isDefaultBilling) && (
                      <span className="mt-1 block text-sm text-taupe">
                        {address.isDefaultShipping && address.isDefaultBilling
                          ? "Default for delivery and billing"
                          : address.isDefaultShipping
                            ? "Default for delivery"
                            : "Default for billing"}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          {!erased && (
            <Panel
              title="Support notes"
              description="For staff only. The customer never sees them."
            >
              <AdminForm
                action={customerNoteAction.bind(null, user.id)}
                submit="Add note"
                resetOnDone
              >
                <TextArea
                  label="Note"
                  name="body"
                  rows={3}
                  maxLength={2000}
                  required
                />
              </AdminForm>
              {data.notes.length > 0 && (
                <ol className="flex flex-col gap-3 border-t border-line pt-4">
                  {data.notes.map((note) => (
                    <li key={note.id} className="flex flex-col gap-0.5">
                      <span className="text-sm text-taupe">
                        {note.author ?? "Former staff"},{" "}
                        {dateTime.format(note.createdAt)}
                      </span>
                      <p
                        className="text-[0.9375rem] whitespace-pre-line"
                        dir="auto"
                      >
                        {note.body}
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </Panel>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <Panel title="Profile">
            <Facts
              items={[
                [
                  "Email",
                  erased ? (
                    "Erased"
                  ) : (
                    <span key="e" className="break-all">
                      {user.email}
                    </span>
                  ),
                ],
                [
                  "Phone",
                  user.phone ? <span dir="ltr">{user.phone}</span> : "—",
                ],
                [
                  "Language",
                  user.locale ? (languages[user.locale] ?? user.locale) : "—",
                ],
                ["Currency", user.currency ?? "—"],
                ["Joined", dateOnly.format(user.createdAt)],
                ["Paid orders", String(user.orders)],
                ["Spent", money(user.spentMinor, baseCurrency)],
                [
                  "Signed in on",
                  `${data.sessions} ${data.sessions === 1 ? "device" : "devices"}`,
                ],
              ]}
            />
          </Panel>
          <Panel title="Points">
            <Facts
              items={[
                ["Balance", points.balance.toLocaleString("en")],
                [
                  "Invited friends",
                  `${referrals.joined} joined, ${referrals.ordered} ordered`,
                ],
                ["Joined through a friend", points.referredBy ? "Yes" : "No"],
              ]}
            />
            {history.length > 0 && (
              <ul className="flex flex-col gap-1.5 border-t border-line pt-3 text-sm">
                {history.map((entry) => (
                  <li key={entry.id} className="flex justify-between gap-4">
                    <span className="min-w-0">
                      {pointReasons[entry.reason] ?? entry.reason}
                      {entry.orderNumber && (
                        <span dir="ltr"> {entry.orderNumber}</span>
                      )}
                      {entry.note && (
                        <span className="block text-taupe">{entry.note}</span>
                      )}
                      <span className="block text-taupe">
                        {dateOnly.format(entry.createdAt)}
                      </span>
                    </span>
                    <span className="tabular-nums">
                      {entry.points > 0 ? "+" : "−"}
                      {Math.abs(entry.points).toLocaleString("en")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {marketing && open && <PointsAdjustForm userId={user.id} />}
          </Panel>
          {!erased && (
            <Panel title="Messages they agreed to">
              <Facts
                items={[
                  [
                    "Newsletter",
                    data.newsletter?.status === "confirmed"
                      ? `Yes, since ${data.newsletter.confirmedAt ? dateOnly.format(data.newsletter.confirmedAt) : "—"}`
                      : data.newsletter?.status === "pending"
                        ? "Signed up, not yet confirmed"
                        : data.newsletter?.status === "unsubscribed"
                          ? "Unsubscribed"
                          : "No",
                  ],
                  ...data.preferences
                    .filter((pref) => pref.purpose === "marketing")
                    .map(
                      (pref) =>
                        [
                          `Offers by ${pref.channel}`,
                          pref.isEnabled && pref.consentAt
                            ? `Yes, since ${dateOnly.format(pref.consentAt)}`
                            : "No",
                        ] as [string, string],
                    ),
                ]}
              />
              <p className="text-sm text-taupe">
                Offers are only ever sent to people who said yes. Order and
                delivery messages are always sent.
              </p>
            </Panel>
          )}
          {user.status === "deletion_requested" && (
            <Panel title="Asked to be deleted">
              <p className="text-sm text-taupe">
                {user.deletionRequestedAt
                  ? `Asked on ${dateOnly.format(user.deletionRequestedAt)}. `
                  : ""}
                The account is closed and offers have stopped. Erase the
                personal details within a month of the request. Orders, payments
                and tax documents stay, as tax law requires.
              </p>
              {waitingOrders.length > 0 ? (
                <p className="text-sm text-onyx">
                  Still on {waitingOrders.length === 1 ? "its" : "their"} way:{" "}
                  {waitingOrders.join(", ")}. Erase the details once{" "}
                  {waitingOrders.length === 1 ? "it arrives" : "they arrive"}.
                </p>
              ) : (
                edit && (
                  <AdminForm
                    action={eraseCustomerAction.bind(null, user.id)}
                    submit="Erase the personal details"
                    variant="outline"
                    confirm="Erase this customer's name, email, phone, addresses, saved pieces, reviews and messages? This cannot be undone."
                  />
                )
              )}
            </Panel>
          )}
          {user.status === "deleted" && (
            <Panel title="Deleted">
              <p className="text-sm text-taupe">
                The personal details are erased, at the customer&apos;s request.
                The orders stay for the tax records.
              </p>
            </Panel>
          )}
          {edit && open && (
            <Panel title="Account">
              {user.status === "active" ? (
                <>
                  <p className="text-sm text-taupe">
                    A suspended customer is signed out everywhere and cannot
                    sign in or order with this account until it is opened again.
                  </p>
                  <AdminForm
                    action={customerStatusAction.bind(
                      null,
                      user.id,
                      "suspended",
                    )}
                    submit="Suspend account"
                    variant="outline"
                    confirm="Suspend this account and sign the customer out everywhere?"
                  >
                    <Input label="Why" name="reason" maxLength={300} required />
                  </AdminForm>
                </>
              ) : (
                <AdminForm
                  action={customerStatusAction.bind(null, user.id, "active")}
                  submit="Open the account again"
                />
              )}
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}
