/*
 * Adds reference data (currencies, markets, countries, roles, categories, attributes, the provider
 * and carrier switchboard). Safe to run again. Adds no products, prices or tax rates.
 *   npm run db:seed
 */
import { connectFromEnv, migrateIfLocal } from "../src/db/connect";
import { seedReferenceData } from "../src/db/seed/reference";

async function main() {
  const connection = connectFromEnv();
  try {
    await migrateIfLocal(connection);
    await seedReferenceData(connection.db);
    console.log(`Reference data is in place (${connection.kind}).`);
  } finally {
    await connection.close();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
