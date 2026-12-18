/*
 * Runs the background jobs once: re-checks payments still open after a few minutes, expires unpaid
 * orders (their held pieces go back on sale), asks carriers where parcels on their way are, clears
 * away expired quotes and staff sign-ins, issues tax documents still missing and fetches the day's
 * exchange rates when the owner chose that, clears server errors older than 30 days, queues the
 * day's security alerts for staff, then sends what waits in the message outbox: the same work as
 * POST /api/jobs/run, which the host's scheduler calls (docs/deployment.md). Stop the dev server
 * first when using the local database.
 *   npm run jobs
 */
import "./load-env";
import { connectFromEnv, migrateIfLocal } from "../src/db/connect";
import { reconcilePayments } from "../src/lib/payments/core";
import { onOrderPaid, resolver } from "../src/lib/payments/service";
import {
  purgeExpiredQuotes,
  trackOpenShipments,
} from "../src/lib/shipping/core";
import { shippingMode } from "../src/lib/shipping/registry";
import { carrierResolver, onShipmentNotice } from "../src/lib/shipping/service";
import { purgeStaffSessions } from "../src/lib/staff/core";
import { issueMissingDocuments } from "../src/lib/invoicing/core";
import { invoiceResolver } from "../src/lib/invoicing/keys";
import { fetchRatesIfDue } from "../src/lib/money/rates-feed";
import { queueBagReminders } from "../src/lib/marketing/bag-reminders";
import { rewardSweep } from "../src/lib/marketing/loyalty";
import {
  channelsAvailable,
  deliverOutbox,
  notifyMissingRefunds,
} from "../src/lib/messages/service";
import { purgeServerErrors } from "../src/lib/monitoring/errors";
import { alertStaff } from "../src/lib/monitoring/staff-alerts";

async function main() {
  const connection = connectFromEnv();
  try {
    await migrateIfLocal(connection);
    const result = await reconcilePayments(
      connection.db,
      resolver,
      onOrderPaid(connection.db),
    );
    console.log(
      `Checked ${result.checked} open payment(s); expired ${result.expired} unpaid order(s).`,
    );
    const tracking = await trackOpenShipments(
      connection.db,
      carrierResolver,
      shippingMode(),
      onShipmentNotice(connection.db),
    );
    await purgeExpiredQuotes(connection.db);
    await purgeStaffSessions(connection.db);
    const documents = await issueMissingDocuments(
      connection.db,
      invoiceResolver,
    );
    const rates = await fetchRatesIfDue(connection.db);
    await notifyMissingRefunds(connection.db);
    await rewardSweep(connection.db);
    const reminders = await queueBagReminders(connection.db);
    const errorsRemoved = await purgeServerErrors(connection.db);
    const staffAlerts = await alertStaff(
      connection.db,
      channelsAvailable().email,
    );
    const messages = await deliverOutbox(connection.db);
    console.log(
      `Asked carriers about ${tracking.checked} parcel(s): ${tracking.changed} moved on${tracking.failed ? `, ${tracking.failed} carrier answer(s) missing` : ""}.`,
    );
    console.log(
      `Tax documents: ${documents.issued} issued, ${documents.failed} not issued. Exchange rates: ${rates}.`,
    );
    console.log(`Bag reminders queued: ${reminders}.`);
    console.log(
      `Old server errors cleared: ${errorsRemoved}. Security alerts queued for staff: ${staffAlerts}.`,
    );
    console.log(
      `Messages: ${messages.sent} sent, ${messages.outbox} to the local outbox, ${messages.retry} to try again, ${messages.failed} failed, ${messages.cancelled} held or cancelled.`,
    );
  } finally {
    await connection.close();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
