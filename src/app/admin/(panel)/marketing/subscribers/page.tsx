import type { Metadata } from "next";
import Link from "next/link";
import { removeSubscriberAction } from "@/app/admin/actions/messages";
import { AdminForm } from "@/components/admin/forms";
import {
  Empty,
  NoAccess,
  PageHeader,
  Pagination,
  Pill,
  dateOnly,
  table,
  type PillTone,
} from "@/components/admin/ui";
import { buttonClasses } from "@/components/ui/Button";
import { getDb } from "@/db";
import { SUBSCRIBER_PAGE, listSubscribers } from "@/lib/admin/messages";
import { cn } from "@/lib/cn";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Newsletter list" };

const statuses: Record<string, [string, PillTone]> = {
  pending: ["Not confirmed yet", "neutral"],
  confirmed: ["Subscribed", "emerald"],
  unsubscribed: ["Unsubscribed", "topaz"],
};

const languages: Record<string, string> = {
  en: "English",
  ar: "Arabic",
  he: "Hebrew",
};

export default async function SubscribersPage({
  searchParams,
}: PageProps<"/admin/marketing/subscribers">) {
  const member = await requireStaff();
  if (!can(member, "marketing.manage"))
    return <NoAccess what="the newsletter list" />;
  const query = await searchParams;
  const one = (value: string | string[] | undefined) =>
    typeof value === "string" ? value : "";
  const status = one(query.status) in statuses ? one(query.status) : "";
  const q = one(query.q).slice(0, 100);
  const list = await listSubscribers(await getDb(), {
    status,
    q,
    page: Number(one(query.page)) || 1,
  });
  const href = (page: number, nextStatus = status) => {
    const params = new URLSearchParams();
    if (nextStatus) params.set("status", nextStatus);
    if (q) params.set("q", q);
    if (page > 1) params.set("page", String(page));
    const text = params.toString();
    return text
      ? `/admin/marketing/subscribers?${text}`
      : "/admin/marketing/subscribers";
  };
  const pages = Math.max(1, Math.ceil(list.total / SUBSCRIBER_PAGE));
  return (
    <>
      <PageHeader
        title="Newsletter list"
        description="Sign-ups from the shop's footer. An address receives campaigns only after it confirms from the email it was sent. Customers who switched on offers in their account count too, and are shown on the Campaigns page."
      />
      <nav aria-label="By status" className="flex flex-wrap gap-1">
        {[
          ["", "All"] as const,
          ...Object.entries(statuses).map(([k, v]) => [k, v[0]] as const),
        ].map(([key, label]) => (
          <Link
            key={key || "all"}
            href={href(1, key)}
            aria-current={key === status ? "page" : undefined}
            className={cn(
              "rounded-full px-3 py-1 text-sm",
              key === status
                ? "bg-onyx text-pearl"
                : "text-taupe hover:bg-sand/60 hover:text-onyx",
            )}
          >
            {label}
            {key && list.totals[key as keyof typeof list.totals] ? (
              <span className="ms-1.5 tabular-nums opacity-70">
                {list.totals[key as keyof typeof list.totals]}
              </span>
            ) : null}
          </Link>
        ))}
      </nav>
      <form
        role="search"
        action="/admin/marketing/subscribers"
        className="flex flex-wrap items-end gap-3"
      >
        {status && <input type="hidden" name="status" value={status} />}
        <label className="flex min-w-60 flex-1 flex-col gap-1 text-sm font-medium">
          Search
          <input
            name="q"
            type="search"
            defaultValue={q}
            placeholder="Email address"
            className="h-10 rounded-[var(--radius-control)] border border-stroke bg-pearl px-3 text-[0.9375rem]"
          />
        </label>
        <button
          type="submit"
          className={buttonClasses("outline", "sm", "h-10")}
        >
          Show
        </button>
      </form>
      {list.rows.length === 0 ? (
        <Empty>
          {status || q
            ? "No addresses match."
            : "Nobody has signed up yet. The sign-up form is in the shop's footer once an email service is connected."}
        </Empty>
      ) : (
        <div className={table.wrap}>
          <table className={table.table}>
            <thead className={table.head}>
              <tr>
                <th className={table.th}>Email</th>
                <th className={table.th}>Language</th>
                <th className={table.th}>Status</th>
                <th className={table.th}>Signed up</th>
                <th className={table.th}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.rows.map((row) => {
                const [label, tone] = statuses[row.status] ?? [
                  row.status,
                  "neutral",
                ];
                return (
                  <tr key={row.id} className={table.row}>
                    <td className={table.td}>
                      <bdi dir="ltr" className="whitespace-nowrap">
                        {row.email}
                      </bdi>
                      <span className="block text-sm text-taupe">
                        From {row.source}
                      </span>
                    </td>
                    <td className={table.td}>
                      {languages[row.locale] ?? row.locale}
                    </td>
                    <td className={table.td}>
                      <Pill tone={tone}>{label}</Pill>
                      {row.confirmedAt && row.status === "confirmed" && (
                        <span className="block pt-1 text-sm text-taupe">
                          Confirmed {dateOnly.format(row.confirmedAt)}
                        </span>
                      )}
                    </td>
                    <td className={cn(table.td, "whitespace-nowrap")}>
                      {dateOnly.format(row.createdAt)}
                    </td>
                    <td className={table.td}>
                      {row.status !== "unsubscribed" && (
                        <AdminForm
                          action={removeSubscriberAction.bind(null, row.id)}
                          submit="Remove"
                          variant="outline"
                          confirm={`Take ${row.email} off the list? They get no more marketing email until they sign up again.`}
                          inline
                        />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Pagination page={list.page} pages={pages} href={(p) => href(p)} />
    </>
  );
}
