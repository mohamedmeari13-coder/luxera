import { cookies } from "next/headers";
import { getDb } from "@/db";
import { auditStaff } from "@/lib/audit";
import { toCsv } from "@/lib/admin/csv";
import { reportMonths, taxReport } from "@/lib/admin/tax";
import { minorUnits, isCurrencyCode } from "@/lib/money/currencies";
import { paymentMode } from "@/lib/payments/registry";
import { can, staffSession } from "@/lib/staff/core";
import { STAFF_COOKIE } from "@/lib/staff/session";

const amount = (minor: number, currency: string) => {
  const digits = isCurrencyCode(currency) ? minorUnits[currency] : 2;
  return (minor / 10 ** digits).toFixed(digits);
};

/** The tax report as a CSV download, for staff with the tax settings. */
export async function GET(request: Request) {
  const token = (await cookies()).get(STAFF_COOKIE)?.value;
  const db = await getDb();
  const session = token ? await staffSession(db, token) : null;
  if (!session || !can(session.member, "settings.tax"))
    return new Response("Sign in to the admin panel first.", { status: 401 });
  const url = new URL(request.url);
  const range = reportMonths(
    url.searchParams.get("from") ?? undefined,
    url.searchParams.get("to") ?? undefined,
  );
  const mode = paymentMode();
  const rows = await taxReport(db, range.from, range.to, mode);
  const csv = toCsv([
    [
      "month",
      "country",
      "tax_scheme",
      "currency",
      "orders",
      "paid",
      "tax_included",
      "refunded",
    ],
    ...rows.map((row) => [
      row.month,
      row.country,
      row.scheme,
      row.currency,
      String(row.orders),
      amount(row.salesMinor, row.currency),
      amount(row.taxMinor, row.currency),
      amount(row.refundedMinor, row.currency),
    ]),
  ]);
  await auditStaff(db, {
    action: "tax_report.exported",
    actorUserId: session.member.id,
    entityType: "report",
    entityId: "tax",
    after: { from: range.fromMonth, to: range.toMonth, mode },
  });
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="tax-${range.fromMonth}-to-${range.toMonth}${mode === "test" ? "-test" : ""}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
