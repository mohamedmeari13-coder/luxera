import { timingSafeEqual } from "node:crypto";
import { getDb } from "@/db";
import { env } from "@/lib/env";
import { reconcilePayments } from "@/lib/payments/core";
import { onOrderPaid, resolver } from "@/lib/payments/service";
import { purgeExpiredQuotes, trackOpenShipments } from "@/lib/shipping/core";
import { shippingMode } from "@/lib/shipping/registry";
import { carrierResolver, onShipmentNotice } from "@/lib/shipping/service";
import { purgeStaffSessions } from "@/lib/staff/core";
import { issueMissingDocuments } from "@/lib/invoicing/core";
import { invoiceResolver } from "@/lib/invoicing/keys";
import { fetchRatesIfDue } from "@/lib/money/rates-feed";
import { queueBagReminders } from "@/lib/marketing/bag-reminders";
import { rewardSweep } from "@/lib/marketing/loyalty";
import {
  channelsAvailable,
  deliverOutbox,
  notifyMissingRefunds,
} from "@/lib/messages/service";
import { purgeServerErrors } from "@/lib/monitoring/errors";
import { alertStaff } from "@/lib/monitoring/staff-alerts";

/*
 * Background jobs, for the host's scheduler (every 5 minutes is enough):
 *   curl -X POST -H "Authorization: Bearer $JOBS_SECRET" https://<store>/api/jobs/run
 * Re-checks payments still open after a few minutes (in case a webhook was lost), expires unpaid
 * orders, letting their held pieces go, and asks carriers where parcels on their way are (each at
 * most every two hours), clears away expired quotes and staff sign-ins, issues tax documents still
 * missing and, when the owner chose it, fetches the day's exchange rates. Then sends what waits in
 * the message outbox (new messages and retries), after queuing the day's security alerts for staff
 * and clearing server errors older than 30 days. Closed (404) unless JOBS_SECRET is set.
 */

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const secret = env().JOBS_SECRET;
  if (!secret) return new Response("not found", { status: 404 });
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    return new Response("unauthorized", { status: 401 });
  const db = await getDb();
  const payments = await reconcilePayments(db, resolver, onOrderPaid(db));
  const tracking = await trackOpenShipments(
    db,
    carrierResolver,
    shippingMode(),
    onShipmentNotice(db),
  );
  const quotesRemoved = await purgeExpiredQuotes(db);
  const staffSessionsRemoved = await purgeStaffSessions(db);
  const documents = await issueMissingDocuments(db, invoiceResolver);
  const rates = await fetchRatesIfDue(db);
  const refundMessages = await notifyMissingRefunds(db);
  const points = await rewardSweep(db);
  const bagReminders = await queueBagReminders(db);
  const errorsRemoved = await purgeServerErrors(db);
  const staffAlerts = await alertStaff(db, channelsAvailable().email);
  const messages = await deliverOutbox(db);
  return Response.json(
    {
      ...payments,
      tracking,
      quotesRemoved,
      staffSessionsRemoved,
      documents,
      rates,
      refundMessages,
      points,
      bagReminders,
      errorsRemoved,
      staffAlerts,
      messages,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
