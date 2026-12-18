/*
 * Applies database migrations (the SQL files in drizzle/). Run before a new version starts serving:
 *   npm run db:migrate
 * Uses DATABASE_MIGRATION_URL when set: the owner login, on the provider's direct (unpooled) address.
 * The shop itself runs as a login without the right to change tables (scripts/app-role.sql), so
 * migrations need the owner. Otherwise DATABASE_URL, or the local database in .data/pglite.
 * Stop the dev server first when using the local database: it allows one process at a time.
 */
import { connectFromEnv } from "../src/db/connect";

async function main() {
  const connection = connectFromEnv(
    process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL,
  );
  try {
    await connection.migrate();
    console.log(`Migrations applied (${connection.kind}).`);
  } finally {
    await connection.close();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
