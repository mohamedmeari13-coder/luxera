import type { Metadata } from "next";
import Link from "next/link";
import { BagRemindersForm } from "@/components/admin/RewardForms";
import {
  Empty,
  Facts,
  NoAccess,
  PageHeader,
  Pagination,
  Panel,
  Pill,
  dateTime,
  table,
} from "@/components/admin/ui";
import { getDb } from "@/db";
import { money } from "@/lib/admin/format";
import {
  BAG_PAGE,
  bagReminderSettings,
  listUnfinishedBags,
} from "@/lib/marketing/bag-reminders";
import { channelsAvailable } from "@/lib/messages/service";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Unfinished bags" };

const languages: Record<string, string> = {
  en: "English",
  ar: "Arabic",
  he: "Hebrew",
};

export default async function UnfinishedBagsPage({
  searchParams,
}: PageProps<"/admin/marketing/bags">) {
  const member = await requireStaff();
  if (!can(member, "marketing.manage"))
    return <NoAccess what="unfinished bags" />;
  const query = await searchParams;
  const page = Number(typeof query.page === "string" ? query.page : 1) || 1;
  const db = await getDb();
  const [list, settings] = await Promise.all([
    listUnfinishedBags(db, { page, days: 30 }),
    bagReminderSettings(db),
  ]);
  const pages = Math.max(1, Math.ceil(list.total / BAG_PAGE));
  const email = channelsAvailable().email;
  return (
    <>
      <PageHeader
        title="Unfinished bags"
        description="Bags with pieces in them, changed in the last 30 days, that have not been ordered. A bag closes when its order is paid. Pieces in a bag are not held: stock is set aside only while an order waits for payment."
      />
      <Panel title="Reminder email">
        {!email && (
          <p className="text-sm text-topaz">
            No email service is connected yet, so the box at checkout is hidden
            and no reminder can go. Connect one in Settings → Messages.
          </p>
        )}
        <BagRemindersForm initial={settings} />
      </Panel>
      <Panel title="Last 30 days">
        <Facts
          items={[
            ["Bags now", String(list.total)],
            ["Reminders sent", String(list.reminded)],
            ["Ordered after a reminder", String(list.recovered)],
          ]}
        />
      </Panel>
      {list.rows.length === 0 ? (
        <Empty>No unfinished bags.</Empty>
      ) : (
        <div className={table.wrap}>
          <table className={table.table}>
            <thead className={table.head}>
              <tr>
                <th className={table.th}>Shopper</th>
                <th className={`${table.th} text-right`}>Pieces</th>
                <th className={`${table.th} text-right`}>Value</th>
                <th className={table.th}>Reminder</th>
                <th className={table.th}>Language</th>
                <th className={table.th}>Last change</th>
              </tr>
            </thead>
            <tbody>
              {list.rows.map((bag) => {
                const who = bag.customerEmail ?? bag.checkoutEmail;
                return (
                  <tr key={bag.id} className={table.row}>
                    <td className={table.td}>
                      {bag.userId ? (
                        <Link
                          href={`/admin/customers/${bag.userId}`}
                          className={table.link}
                        >
                          {bag.customerName || who}
                        </Link>
                      ) : who ? (
                        <span dir="ltr" className="whitespace-nowrap">
                          {who}
                        </span>
                      ) : (
                        <span className="text-taupe">
                          Guest, no email given
                        </span>
                      )}
                    </td>
                    <td className={table.num}>{bag.pieces}</td>
                    <td className={table.num}>
                      {money(bag.valueMinor, bag.currencyCode)}
                    </td>
                    <td className={table.td}>
                      {bag.recoveryEmailSentAt ? (
                        <Pill tone="sapphire">
                          Sent {dateTime.format(bag.recoveryEmailSentAt)}
                        </Pill>
                      ) : bag.recoveryEmail ? (
                        <Pill tone="emerald">Asked for one</Pill>
                      ) : (
                        <span className="text-taupe">Not asked</span>
                      )}
                    </td>
                    <td className={table.td}>
                      {languages[bag.locale] ?? bag.locale}
                    </td>
                    <td className={`${table.td} whitespace-nowrap`}>
                      {dateTime.format(bag.updatedAt)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Pagination
        page={list.page}
        pages={pages}
        href={(n) =>
          n > 1 ? `/admin/marketing/bags?page=${n}` : "/admin/marketing/bags"
        }
      />
    </>
  );
}
