/*
 * Adds the demo catalogue (sample products with drawn pictures) and demo delivery rates (the
 * store's own flat rates for Israel, main EU countries and the UK) for development and review.
 * Refuses to run against a deployed database: demo products must never be for sale.
 *   npm run db:seed:demo
 */
import { connectFromEnv, migrateIfLocal } from "../src/db/connect";
import { seedDemoCatalog } from "../src/db/seed/demo";
import { seedDemoShipping } from "../src/db/seed/demo-shipping";
import { seedReferenceData } from "../src/db/seed/reference";

async function main() {
  const appEnv = process.env.APP_ENV ?? "local";
  if (appEnv !== "local" && appEnv !== "test") {
    throw new Error(
      `The demo catalogue is only for local and test databases (APP_ENV is "${appEnv}").`,
    );
  }
  if (process.env.NODE_ENV === "production")
    throw new Error("The demo catalogue is not loaded in production mode.");

  const connection = connectFromEnv();
  try {
    await migrateIfLocal(connection);
    await seedReferenceData(connection.db);
    const added = await seedDemoCatalog(connection.db);
    console.log(
      added > 0
        ? `Added ${added} demo products (${connection.kind}).`
        : `Demo products are already in place (${connection.kind}).`,
    );
    const zones = await seedDemoShipping(connection.db);
    console.log(
      zones > 0
        ? `Added ${zones} demo delivery zones with the store's own flat rates.`
        : "Demo delivery zones are already in place.",
    );
  } finally {
    await connection.close();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
