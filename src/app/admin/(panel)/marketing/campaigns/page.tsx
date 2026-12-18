import type { Metadata } from "next";
import Link from "next/link";
import {
  Empty,
  NoAccess,
  PageHeader,
  Pagination,
  Panel,
  Pill,
  dateOnly,
  table,
} from "@/components/admin/ui";
import { buttonClasses } from "@/components/ui/Button";
import { getDb } from "@/db";
import {
  CAMPAIGN_PAGE,
  audienceSizes,
  channelNames,
  listCampaigns,
} from "@/lib/admin/messages";
import { cn } from "@/lib/cn";
import type { Channel } from "@/lib/messages/templates";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";
import { campaignStatus } from "./status";

export const metadata: Metadata = { title: "Campaigns" };

export default async function CampaignsPage({
  searchParams,
}: PageProps<"/admin/marketing/campaigns">) {
  const member = await requireStaff();
  if (!can(member, "marketing.manage")) return <NoAccess what="campaigns" />;
  const query = await searchParams;
  const db = await getDb();
  const [list, sizes] = await Promise.all([
    listCampaigns(db, Number(query.page) || 1),
    audienceSizes(db),
  ]);
  const pages = Math.max(1, Math.ceil(list.total / CAMPAIGN_PAGE));
  return (
    <>
      <PageHeader
        title="Campaigns"
        description="News and offers to the people who agreed to receive them, each in their own language. Everyone else is left out, and every message carries a way to stop them."
        actions={
          <Link
            href="/admin/marketing/campaigns/new"
            className={buttonClasses("solid", "sm")}
          >
            New campaign
          </Link>
        }
      />
      <Panel title="Who would receive a campaign today">
        <div className="grid gap-4 sm:grid-cols-3">
          {(Object.keys(sizes) as Channel[]).map((channel) => (
            <div key={channel} className="flex flex-col gap-1">
              <p className="text-sm text-taupe">{channelNames[channel]}</p>
              <p className="font-display text-3xl tabular-nums">
                {sizes[channel].total}
              </p>
              <p className="text-sm text-taupe">
                English {sizes[channel].byLocale.en}, Arabic{" "}
                {sizes[channel].byLocale.ar}, Hebrew{" "}
                {sizes[channel].byLocale.he}
              </p>
            </div>
          ))}
        </div>
        <p className="text-sm text-taupe">
          Email: customers who switched on offers with a confirmed address, and
          newsletter sign-ups that confirmed. SMS and WhatsApp: customers who
          switched them on and confirmed their phone number.
        </p>
      </Panel>
      {list.rows.length === 0 ? (
        <Empty>No campaigns yet.</Empty>
      ) : (
        <div className={table.wrap}>
          <table className={table.table}>
            <thead className={table.head}>
              <tr>
                <th className={table.th}>Campaign</th>
                <th className={table.th}>Channel</th>
                <th className={table.th}>Status</th>
                <th className={cn(table.th, "text-right")}>People</th>
                <th className={table.th}>Sent</th>
              </tr>
            </thead>
            <tbody>
              {list.rows.map((row) => {
                const [label, tone] = campaignStatus[row.status] ?? [
                  row.status,
                  "neutral",
                ];
                return (
                  <tr key={row.id} className={table.row}>
                    <td className={table.td}>
                      <Link
                        href={`/admin/marketing/campaigns/${row.id}`}
                        className={table.link}
                      >
                        {row.name}
                      </Link>
                      <span className="block text-sm text-taupe">
                        Created {dateOnly.format(row.createdAt)}
                      </span>
                    </td>
                    <td className={table.td}>{channelNames[row.channel]}</td>
                    <td className={table.td}>
                      <Pill tone={tone}>{label}</Pill>
                    </td>
                    <td className={table.num}>{row.audienceSize ?? "—"}</td>
                    <td className={cn(table.td, "whitespace-nowrap")}>
                      {row.sentAt ? dateOnly.format(row.sentAt) : "—"}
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
        href={(p) =>
          p > 1
            ? `/admin/marketing/campaigns?page=${p}`
            : "/admin/marketing/campaigns"
        }
      />
    </>
  );
}
