import type { Metadata } from "next";
import Link from "next/link";
import { contactStatusAction } from "@/app/admin/actions/inbox";
import { AdminForm } from "@/components/admin/forms";
import {
  Empty,
  NoAccess,
  PageHeader,
  Pagination,
  dateTime,
} from "@/components/admin/ui";
import { getDb } from "@/db";
import * as s from "@/db/schema";
import { inArray } from "drizzle-orm";
import {
  CONTACT_PAGE,
  isContactStatus,
  listContactMessages,
  type ContactStatus,
} from "@/lib/content/contact";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Contact messages" };

const tabs: Array<[ContactStatus, string]> = [
  ["new", "New"],
  ["answered", "Answered"],
  ["closed", "Closed"],
];
const topics = {
  order: "An order",
  product: "A piece",
  returns: "A return or exchange",
  other: "Something else",
} as const;
const languages: Record<string, string> = {
  en: "English",
  ar: "Arabic",
  he: "Hebrew",
};
const link =
  "underline decoration-line underline-offset-4 hover:decoration-onyx";

export default async function InboxPage({
  searchParams,
}: PageProps<"/admin/inbox">) {
  const member = await requireStaff();
  if (!can(member, "customers.view"))
    return <NoAccess what="contact messages" />;
  const query = await searchParams;
  const status: ContactStatus =
    typeof query.status === "string" && isContactStatus(query.status)
      ? query.status
      : "new";
  const page = Number(typeof query.page === "string" ? query.page : 1) || 1;
  const db = await getDb();
  const list = await listContactMessages(db, { status, page });
  const numbers = list.rows
    .map((row) => row.orderNumber)
    .filter((n): n is string => Boolean(n));
  const orders = numbers.length
    ? await db
        .select({ id: s.orders.id, number: s.orders.number })
        .from(s.orders)
        .where(inArray(s.orders.number, numbers))
    : [];
  const pages = Math.max(1, Math.ceil(list.counts[status] / CONTACT_PAGE));
  const href = (tab: ContactStatus, n = 1) => {
    const params = new URLSearchParams();
    if (tab !== "new") params.set("status", tab);
    if (n > 1) params.set("page", String(n));
    const text = params.toString();
    return text ? `/admin/inbox?${text}` : "/admin/inbox";
  };
  return (
    <>
      <PageHeader
        title="Contact messages"
        description="Messages sent from the shop's Contact page. Answer from the store's mailbox (the email link opens a reply), then mark the message answered."
      />
      <nav aria-label="Message lists" className="flex flex-wrap gap-2">
        {tabs.map(([key, label]) => (
          <Link
            key={key}
            href={href(key)}
            aria-current={key === status ? "page" : undefined}
            className={
              key === status
                ? "rounded-full bg-onyx px-4 py-1.5 text-sm text-ivory"
                : "rounded-full border border-stroke px-4 py-1.5 text-sm text-onyx hover:border-onyx"
            }
          >
            {label} ({list.counts[key]})
          </Link>
        ))}
      </nav>
      {list.rows.length === 0 ? (
        <Empty>
          {status === "new" ? "No new messages." : "None in this list."}
        </Empty>
      ) : (
        <ul className="flex flex-col gap-4">
          {list.rows.map((row) => {
            const order = orders.find((o) => o.number === row.orderNumber);
            const subject = encodeURIComponent(
              row.orderNumber
                ? `Your order ${row.orderNumber}`
                : "Your message",
            );
            return (
              <li
                key={row.id}
                className="flex flex-col gap-3 rounded-[var(--radius-control)] border border-line bg-ivory p-5"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <span className="font-medium" dir="auto">
                    {row.name}
                  </span>
                  <span className="text-sm text-taupe">
                    {dateTime.format(row.createdAt)}
                  </span>
                </div>
                <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[8rem_minmax(0,1fr)]">
                  <dt className="text-taupe">About</dt>
                  <dd>{topics[row.topic]}</dd>
                  <dt className="text-taupe">Email</dt>
                  <dd>
                    <a
                      href={`mailto:${row.email}?subject=${subject}`}
                      className={link}
                      dir="ltr"
                    >
                      {row.email}
                    </a>
                  </dd>
                  {row.phone && (
                    <>
                      <dt className="text-taupe">Phone</dt>
                      <dd dir="ltr" className="text-start">
                        {row.phone}
                      </dd>
                    </>
                  )}
                  {row.orderNumber && (
                    <>
                      <dt className="text-taupe">Order</dt>
                      <dd>
                        {order ? (
                          <Link
                            href={`/admin/orders/${order.id}`}
                            className={link}
                          >
                            {row.orderNumber}
                          </Link>
                        ) : (
                          <>
                            {row.orderNumber}{" "}
                            <span className="text-taupe">
                              (no order has this number)
                            </span>
                          </>
                        )}
                      </dd>
                    </>
                  )}
                  <dt className="text-taupe">Language</dt>
                  <dd>{languages[row.locale] ?? row.locale}</dd>
                  {row.userId && (
                    <>
                      <dt className="text-taupe">Account</dt>
                      <dd>
                        <Link
                          href={`/admin/customers/${row.userId}`}
                          className={link}
                        >
                          Signed-in customer
                        </Link>
                      </dd>
                    </>
                  )}
                </dl>
                <p
                  dir="auto"
                  className="max-w-[70ch] whitespace-pre-line text-[0.9375rem] leading-relaxed text-onyx/85"
                >
                  {row.message}
                </p>
                <div className="flex flex-wrap gap-2">
                  {row.status !== "answered" && (
                    <AdminForm
                      inline
                      submit="Mark answered"
                      action={contactStatusAction.bind(
                        null,
                        row.id,
                        "answered",
                      )}
                    />
                  )}
                  {row.status !== "closed" && (
                    <AdminForm
                      inline
                      variant="outline"
                      submit="Close without answer"
                      action={contactStatusAction.bind(null, row.id, "closed")}
                    />
                  )}
                  {row.status !== "new" && (
                    <AdminForm
                      inline
                      variant="outline"
                      submit="Back to new"
                      action={contactStatusAction.bind(null, row.id, "new")}
                    />
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <Pagination page={page} pages={pages} href={(n) => href(status, n)} />
    </>
  );
}
