import type { Metadata } from "next";
import Link from "next/link";
import {
  Empty,
  NoAccess,
  PageHeader,
  Pagination,
  Panel,
  Pill,
  dateTime,
  table,
} from "@/components/admin/ui";
import { buttonClasses } from "@/components/ui/Button";
import { getDb } from "@/db";
import { words } from "@/lib/admin/format";
import {
  activityLog,
  browserSummary,
  failureWords,
  securityAlerts,
  signInHistory,
} from "@/lib/admin/security";
import { cn } from "@/lib/cn";
import { recentServerErrors } from "@/lib/monitoring/errors";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Security" };

const whoWords = {
  admin: "Staff",
  system: "The store",
  customer: "Customers",
  provider: "Providers",
} as const;
type Who = keyof typeof whoWords;

/** What failed, from Next.js's route type. */
const kindWords: Record<string, string> = {
  render: "A page",
  route: "An API address",
  action: "A form",
  proxy: "Before a page",
};

export default async function SecurityPage({
  searchParams,
}: PageProps<"/admin/security">) {
  const member = await requireStaff();
  if (!can(member, "security.view")) return <NoAccess what="security" />;
  const query = await searchParams;
  const one = (value: string | string[] | undefined) =>
    typeof value === "string" ? value : "";
  const who = one(query.who) in whoWords ? (one(query.who) as Who) : undefined;
  const q = one(query.q).slice(0, 80);
  const db = await getDb();
  const [alerts, problems, signIns, log] = await Promise.all([
    securityAlerts(db),
    recentServerErrors(db, 20),
    signInHistory(db, 40),
    activityLog(db, { who, q, page: Number(one(query.page)) || 1 }),
  ]);
  const href = (p: number) => {
    const params = new URLSearchParams();
    if (who) params.set("who", who);
    if (q) params.set("q", q);
    if (p > 1) params.set("page", String(p));
    const text = params.toString();
    return text
      ? `/admin/security?${text}#activity`
      : "/admin/security#activity";
  };
  return (
    <>
      <PageHeader
        title="Security"
        description="Alerts, server problems, staff sign-ins and everything done in the panel. Nobody can change an entry in the activity log: the database refuses."
      />
      <Panel title="Alerts">
        {alerts.length === 0 ? (
          <p className="text-[0.9375rem]">Nothing needs attention.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {alerts.map((alert) => (
              <li
                key={alert.text}
                className={cn(
                  "border-s-2 px-4 py-3 text-[0.9375rem]",
                  alert.tone === "garnet"
                    ? "border-garnet bg-garnet-wash"
                    : "border-topaz bg-topaz-wash",
                )}
              >
                {alert.text}
              </li>
            ))}
          </ul>
        )}
        <p className="text-sm text-taupe">
          Red alerts are also emailed, at most once a day each, to staff who can
          see this page.
        </p>
      </Panel>
      <Panel
        id="problems"
        title="Server problems"
        description="The latest 20, kept 30 days: a page, form or API address that failed. Only the address and the error are kept, never the visitor's details. The reference is the one shown on the visitor's error page; the host's log has the full error."
      >
        {problems.length === 0 ? (
          <Empty>No server problems.</Empty>
        ) : (
          <div className={table.wrap}>
            <table className={table.table}>
              <thead className={table.head}>
                <tr>
                  <th className={table.th}>When</th>
                  <th className={table.th}>Address</th>
                  <th className={table.th}>Error</th>
                  <th className={table.th}>Reference</th>
                </tr>
              </thead>
              <tbody>
                {problems.map((row) => (
                  <tr key={row.id} className={table.row}>
                    <td className={cn(table.td, "whitespace-nowrap")}>
                      {dateTime.format(row.createdAt)}
                    </td>
                    <td className={cn(table.td, "break-all")} dir="ltr">
                      {row.method} {row.path}
                      <span className="block text-sm text-taupe">
                        {kindWords[row.kind] ?? words(row.kind)}
                      </span>
                    </td>
                    <td className={cn(table.td, "break-words")} dir="ltr">
                      {row.message}
                    </td>
                    <td className={table.td} dir="ltr">
                      {row.digest ?? "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <Panel
        title="Staff sign-ins"
        description="The latest 40, newest first. Failed tries are counted per email and per address, and blocked for a while after too many."
      >
        {signIns.length === 0 ? (
          <Empty>No sign-ins yet.</Empty>
        ) : (
          <div className={table.wrap}>
            <table className={table.table}>
              <thead className={table.head}>
                <tr>
                  <th className={table.th}>When</th>
                  <th className={table.th}>Who</th>
                  <th className={table.th}>Result</th>
                  <th className={table.th}>Address</th>
                  <th className={table.th}>Browser</th>
                </tr>
              </thead>
              <tbody>
                {signIns.map((row) => (
                  <tr key={row.id} className={table.row}>
                    <td className={cn(table.td, "whitespace-nowrap")}>
                      {dateTime.format(row.createdAt)}
                    </td>
                    <td className={table.td}>
                      {row.name ?? row.email}
                      {row.name && (
                        <span className="block text-sm text-taupe">
                          {row.email}
                        </span>
                      )}
                    </td>
                    <td className={table.td}>
                      {row.succeeded ? (
                        <Pill tone="emerald">Signed in</Pill>
                      ) : (
                        <Pill tone="garnet">
                          {failureWords[row.failureReason ?? ""] ?? "Failed"}
                        </Pill>
                      )}
                    </td>
                    <td className={table.td} dir="ltr">
                      {row.ipAddress ?? "—"}
                    </td>
                    <td className={table.td}>
                      {browserSummary(row.userAgent)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <Panel
        title="Activity"
        id="activity"
        description={`${log.total} entries.`}
      >
        <form
          action="/admin/security#activity"
          className="flex flex-wrap items-end gap-3"
        >
          <label className="flex flex-col gap-1 text-sm font-medium">
            Done by
            <select
              name="who"
              defaultValue={who ?? ""}
              className="h-10 rounded-[var(--radius-control)] border border-stroke bg-pearl px-3 text-[0.9375rem]"
            >
              <option value="">Anyone</option>
              {(Object.keys(whoWords) as Who[]).map((key) => (
                <option key={key} value={key}>
                  {whoWords[key]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-w-56 flex-1 flex-col gap-1 text-sm font-medium">
            Search
            <input
              name="q"
              type="search"
              defaultValue={q}
              placeholder="What was done, or a staff name"
              className="h-10 rounded-[var(--radius-control)] border border-stroke bg-pearl px-3 text-[0.9375rem]"
            />
          </label>
          <button
            type="submit"
            className={buttonClasses("outline", "sm", "h-10")}
          >
            Show
          </button>
          {(who || q) && (
            <Link
              href="/admin/security#activity"
              className="h-10 content-center text-sm text-taupe underline underline-offset-4"
            >
              Clear
            </Link>
          )}
        </form>
        {log.rows.length === 0 ? (
          <Empty>Nothing matches.</Empty>
        ) : (
          <ol className="flex flex-col border border-line bg-ivory">
            {log.rows.map((row) => (
              <li
                key={row.id}
                className="flex flex-col gap-1 border-b border-line px-4 py-3 text-[0.9375rem] last:border-b-0"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <span>
                    <span className="font-medium">
                      {words(row.action.replace(/\./g, " "))}
                    </span>
                    {row.entityType && (
                      <span className="text-taupe">
                        {" "}
                        ({words(row.entityType).toLowerCase()}{" "}
                        <span dir="ltr">{row.entityId}</span>)
                      </span>
                    )}
                  </span>
                  <span className="text-sm whitespace-nowrap text-taupe">
                    {dateTime.format(row.createdAt)}
                  </span>
                </div>
                <span className="text-sm text-taupe">
                  {row.actorType === "admin"
                    ? (row.actor ?? row.actorEmail ?? "Former staff")
                    : row.actorType === "customer"
                      ? `Customer ${row.actorEmail ?? ""}`
                      : whoWords[row.actorType]}
                  {row.ipAddress && <span dir="ltr">, {row.ipAddress}</span>}
                </span>
                {row.changes && (
                  <details className="text-sm">
                    <summary className="cursor-pointer text-taupe">
                      What changed
                    </summary>
                    <pre
                      className="mt-1 overflow-x-auto bg-pearl p-3 text-xs leading-relaxed whitespace-pre-wrap"
                      dir="ltr"
                    >
                      {JSON.stringify(row.changes, null, 2)}
                    </pre>
                  </details>
                )}
              </li>
            ))}
          </ol>
        )}
        <Pagination page={log.page} pages={log.pages} href={href} />
      </Panel>
    </>
  );
}
