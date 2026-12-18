import type { Metadata } from "next";
import { endFlashSaleAction } from "@/app/admin/actions/rewards";
import { AdminForm } from "@/components/admin/forms";
import { FlashSaleForm } from "@/components/admin/RewardForms";
import {
  Empty,
  NoAccess,
  PageHeader,
  Panel,
  Pill,
  dateTime,
  table,
  type PillTone,
} from "@/components/admin/ui";
import { getDb } from "@/db";
import {
  flashSaleState,
  listFlashSales,
  rewardScopes,
} from "@/lib/admin/rewards";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Flash sales" };

const states: Record<ReturnType<typeof flashSaleState>, [string, PillTone]> = {
  on: ["On now", "emerald"],
  scheduled: ["Starts later", "sapphire"],
  ended: ["Ended", "neutral"],
};

export default async function FlashSalesPage() {
  const member = await requireStaff();
  if (!can(member, "marketing.manage")) return <NoAccess what="flash sales" />;
  const db = await getDb();
  const [sales, scopes] = await Promise.all([
    listFlashSales(db),
    rewardScopes(db),
  ]);
  return (
    <>
      <PageHeader
        title="Flash sales"
        description="A percentage off chosen categories or pieces, for a set time. The shop shows the old price struck through, and prices go back on their own when the time is up. Pieces that already have a sale price of their own are left alone."
      />
      <Panel title="Start a sale">
        <FlashSaleForm
          scopes={{
            ...scopes,
            markets: scopes.markets.map((m) => ({
              code: m.code,
              name: m.name.en ?? m.code,
            })),
          }}
        />
      </Panel>
      <Panel title="Sales">
        {sales.length === 0 ? (
          <Empty>No sales yet.</Empty>
        ) : (
          <div className={table.wrap}>
            <table className={table.table}>
              <thead className={table.head}>
                <tr>
                  <th className={table.th}>Sale</th>
                  <th className={`${table.th} text-right`}>Off</th>
                  <th className={`${table.th} text-right`}>Prices</th>
                  <th className={table.th}>Starts</th>
                  <th className={table.th}>Ends</th>
                  <th className={table.th}>Status</th>
                  <th className={table.th}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sales.map((sale) => {
                  const state = flashSaleState(sale);
                  const [label, tone] = states[state];
                  return (
                    <tr key={sale.id} className={table.row}>
                      <td className={table.td}>{sale.title.en}</td>
                      <td className={table.num}>
                        {sale.rules.percentBps / 100}%
                      </td>
                      <td className={table.num}>
                        {sale.rules.touched.length}
                        {sale.rules.skipped > 0 && (
                          <span className="block text-sm text-taupe">
                            {sale.rules.skipped} skipped
                          </span>
                        )}
                      </td>
                      <td className={`${table.td} whitespace-nowrap`}>
                        {dateTime.format(sale.startsAt)}
                      </td>
                      <td className={`${table.td} whitespace-nowrap`}>
                        {sale.endsAt ? dateTime.format(sale.endsAt) : "—"}
                      </td>
                      <td className={table.td}>
                        <Pill tone={tone}>{label}</Pill>
                      </td>
                      <td className={table.td}>
                        {state !== "ended" && (
                          <AdminForm
                            action={endFlashSaleAction.bind(null, sale.id)}
                            submit="End now"
                            variant="outline"
                            inline
                            confirm="Take the sale prices off now?"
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
      </Panel>
    </>
  );
}
