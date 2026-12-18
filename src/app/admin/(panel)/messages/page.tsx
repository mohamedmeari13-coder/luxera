import type { Metadata } from "next";
import Link from "next/link";
import {
  cancelMessageAction,
  retryMessageAction,
} from "@/app/admin/actions/messages";
import { AdminForm } from "@/components/admin/forms";
import {
  Empty,
  NoAccess,
  PageHeader,
  Pagination,
  Pill,
  dateTime,
  table,
  type PillTone,
} from "@/components/admin/ui";
import { buttonClasses } from "@/components/ui/Button";
import { getDb } from "@/db";
import { channelNames } from "@/lib/admin/messages";
import { cn } from "@/lib/cn";
import {
  LOCAL_OUTBOX,
  MESSAGE_PAGE,
  messageCounts,
  messageLog,
} from "@/lib/messages/outbox";
import {
  templateInfo,
  type Channel,
  type TemplateName,
} from "@/lib/messages/templates";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Message log" };

const statuses = {
  queued: ["Waiting", "neutral"],
  sending: ["Sending", "sapphire"],
  sent: ["Sent", "emerald"],
  delivered: ["Delivered", "emerald"],
  read: ["Read", "emerald"],
  failed: ["Failed", "garnet"],
  cancelled: ["Not sent", "topaz"],
} as const satisfies Record<string, readonly [string, PillTone]>;

type Status = keyof typeof statuses;

/** Messages that carried a one-time code or link: sent once, never again. */
const oneTime = new Set([
  "verifyEmail",
  "accountExists",
  "resetPassword",
  "phoneCode",
]);

function summary(payload: unknown): string {
  const p = (payload ?? {}) as {
    subject?: string;
    text?: string;
    template?: string;
    paragraphs?: string[];
  };
  if (p.subject) return p.subject;
  if (p.text) return p.text;
  if (p.template) return `Template ${p.template}`;
  return "";
}

export default async function MessageLogPage({
  searchParams,
}: PageProps<"/admin/messages">) {
  const member = await requireStaff();
  if (!can(member, "settings.messages")) return <NoAccess what="messages" />;
  const query = await searchParams;
  const one = (value: string | string[] | undefined) =>
    typeof value === "string" ? value : "";
  const status = one(query.status) in statuses ? one(query.status) : "";
  const channel = one(query.channel) in channelNames ? one(query.channel) : "";
  const template =
    one(query.template) in templateInfo ? one(query.template) : "";
  const q = one(query.q).slice(0, 100);
  const db = await getDb();
  const [log, counts] = await Promise.all([
    messageLog(db, {
      status,
      channel,
      template,
      search: q,
      page: Number(one(query.page)) || 1,
    }),
    messageCounts(db),
  ]);
  const href = (page: number, changes: Record<string, string> = {}) => {
    const params = new URLSearchParams();
    const all = { status, channel, template, q, ...changes };
    for (const [key, value] of Object.entries(all))
      if (value) params.set(key, value);
    if (page > 1) params.set("page", String(page));
    const text = params.toString();
    return text ? `/admin/messages?${text}` : "/admin/messages";
  };
  const pages = Math.max(1, Math.ceil(log.total / MESSAGE_PAGE));
  const field =
    "h-10 rounded-[var(--radius-control)] border border-stroke bg-pearl px-3 text-[0.9375rem]";
  return (
    <>
      <PageHeader
        title="Message log"
        description="Every email, text message and WhatsApp message the store sent or tried to send. Links in messages are not kept here, so nobody can open a customer's order from the log."
        actions={
          can(member, "settings.messages") ? (
            <Link
              href="/admin/settings/messages"
              className={buttonClasses("outline", "sm")}
            >
              Message settings
            </Link>
          ) : null
        }
      />
      <nav
        aria-label="By status, last 30 days"
        className="flex flex-wrap gap-1"
      >
        <Link
          href={href(1, { status: "" })}
          aria-current={!status ? "page" : undefined}
          className={cn(
            "rounded-full px-3 py-1 text-sm",
            !status
              ? "bg-onyx text-pearl"
              : "text-taupe hover:bg-sand/60 hover:text-onyx",
          )}
        >
          All
        </Link>
        {(Object.keys(statuses) as Status[]).map((key) => (
          <Link
            key={key}
            href={href(1, { status: key })}
            aria-current={key === status ? "page" : undefined}
            className={cn(
              "rounded-full px-3 py-1 text-sm",
              key === status
                ? "bg-onyx text-pearl"
                : "text-taupe hover:bg-sand/60 hover:text-onyx",
            )}
          >
            {statuses[key][0]}
            {counts[key] ? (
              <span className="ms-1.5 tabular-nums opacity-70">
                {counts[key]}
              </span>
            ) : null}
          </Link>
        ))}
      </nav>
      <p className="-mt-2 text-sm text-taupe">
        The numbers count the last 30 days.
      </p>
      <form
        role="search"
        action="/admin/messages"
        className="flex flex-wrap items-end gap-3"
      >
        {status && <input type="hidden" name="status" value={status} />}
        <label className="flex flex-col gap-1 text-sm font-medium">
          Channel
          <select name="channel" defaultValue={channel} className={field}>
            <option value="">All</option>
            {(Object.keys(channelNames) as Channel[]).map((key) => (
              <option key={key} value={key}>
                {channelNames[key]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Message
          <select name="template" defaultValue={template} className={field}>
            <option value="">All</option>
            {(Object.keys(templateInfo) as TemplateName[]).map((key) => (
              <option key={key} value={key}>
                {templateInfo[key].label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-56 flex-1 flex-col gap-1 text-sm font-medium">
          To
          <input
            name="q"
            type="search"
            defaultValue={q}
            placeholder="Email address or phone number"
            className={field}
          />
        </label>
        <button
          type="submit"
          className={buttonClasses("outline", "sm", "h-10")}
        >
          Show
        </button>
      </form>
      <p className="text-sm text-taupe">
        {log.total} {log.total === 1 ? "message" : "messages"}.
      </p>
      {log.rows.length === 0 ? (
        <Empty>
          {status || channel || template || q
            ? "No messages match."
            : "No messages yet. Order confirmations, shipping updates and sign-in emails appear here once the store sends them."}
        </Empty>
      ) : (
        <div className={table.wrap}>
          <table className={table.table}>
            <thead className={table.head}>
              <tr>
                <th className={table.th}>When</th>
                <th className={table.th}>To</th>
                <th className={table.th}>Message</th>
                <th className={table.th}>Status</th>
                <th className={table.th}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {log.rows.map((row) => {
                const [label, tone] = statuses[row.status as Status] ?? [
                  row.status,
                  "neutral",
                ];
                const info = templateInfo[row.template as TemplateName];
                const canRetry =
                  (row.status === "failed" || row.status === "cancelled") &&
                  !oneTime.has(row.template) &&
                  row.provider !== LOCAL_OUTBOX;
                return (
                  <tr key={row.id} className={table.row}>
                    <td className={cn(table.td, "whitespace-nowrap text-sm")}>
                      {dateTime.format(row.createdAt)}
                    </td>
                    <td className={table.td}>
                      <bdi dir="ltr" className="whitespace-nowrap">
                        {row.recipient}
                      </bdi>
                      <span className="block text-sm text-taupe">
                        {channelNames[row.channel as Channel]}
                        {row.provider === LOCAL_OUTBOX
                          ? ", local outbox"
                          : row.provider
                            ? `, ${row.provider}`
                            : ""}
                      </span>
                    </td>
                    <td className={cn(table.td, "max-w-md")}>
                      <span className="font-medium">
                        {info?.label ?? row.template}
                      </span>
                      {info?.purpose === "marketing" && (
                        <Pill tone="sapphire" className="ms-2">
                          Marketing
                        </Pill>
                      )}
                      <span
                        dir="auto"
                        className="block truncate text-sm text-taupe"
                      >
                        {summary(row.payload)}
                      </span>
                      {row.orderId && (
                        <Link
                          href={`/admin/orders/${row.orderId}`}
                          className={cn(table.link, "text-sm")}
                        >
                          Open the order
                        </Link>
                      )}
                    </td>
                    <td className={table.td}>
                      <Pill tone={tone}>{label}</Pill>
                      {row.attempts > 1 && (
                        <span className="block pt-1 text-sm text-taupe">
                          {row.attempts} tries
                        </span>
                      )}
                      {row.status === "queued" && row.attempts > 0 && (
                        <span className="block pt-1 text-sm text-taupe">
                          Next try {dateTime.format(row.nextAttemptAt)}
                        </span>
                      )}
                      {row.lastError &&
                        row.status !== "sent" &&
                        row.status !== "delivered" &&
                        row.status !== "read" && (
                          <span className="block max-w-xs pt-1 text-sm break-words text-garnet">
                            {row.lastError}
                          </span>
                        )}
                    </td>
                    <td className={table.td}>
                      {canRetry && (
                        <AdminForm
                          action={retryMessageAction.bind(null, row.id)}
                          submit="Send again"
                          variant="outline"
                          inline
                        />
                      )}
                      {row.status === "queued" && (
                        <AdminForm
                          action={cancelMessageAction.bind(null, row.id)}
                          submit="Cancel"
                          variant="outline"
                          confirm="Cancel this message? It will not be sent."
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
      <Pagination page={log.page} pages={pages} href={(p) => href(p)} />
    </>
  );
}
