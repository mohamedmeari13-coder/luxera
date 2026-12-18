import { mkdirSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { migrate as migratePg } from "drizzle-orm/node-postgres/migrator";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { Pool } from "pg";
import * as schema from "./schema";

/*
 * Two ways to reach Postgres:
 * - a real server (DATABASE_URL), through a connection pool. Use the provider's pooled address.
 * - PGlite, Postgres compiled to WebAssembly, in a folder on this machine. For development and
 *   tests only, so the project runs with no account or service. One process at a time per folder.
 */
export type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export type Connection = {
  db: Database;
  migrate: () => Promise<void>;
  close: () => Promise<void>;
  kind: "postgres" | "pglite";
};

export const migrationsFolder = path.join(process.cwd(), "drizzle");

export function connectPostgres(url: string, poolMax = 10): Connection {
  const pool = new Pool({
    connectionString: url,
    max: poolMax,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    // Stops a runaway query from holding a connection forever.
    statement_timeout: 15_000,
  });
  const db = drizzlePg(pool, { schema }) as unknown as Database;
  return {
    db,
    kind: "postgres",
    migrate: () => migratePg(drizzlePg(pool), { migrationsFolder }),
    close: () => pool.end(),
  };
}

/** `dataDir` undefined = in memory (tests). */
export function connectPglite(dataDir?: string): Connection {
  if (dataDir) mkdirSync(dataDir, { recursive: true });
  const client = dataDir ? new PGlite(dataDir) : new PGlite();
  const db = drizzlePglite(client, { schema }) as unknown as Database;
  return {
    db,
    kind: "pglite",
    migrate: () => migratePglite(drizzlePglite(client), { migrationsFolder }),
    close: () => client.close(),
  };
}

/**
 * The local database folder: .data/pglite, or LOCAL_DATABASE_DIR when set. The browser tests use
 * their own folder (scripts/e2e-server.ts), so they never touch the developer's data. Not used once
 * DATABASE_URL is set, which a deployed site must do.
 */
export const localDataDir = process.env.LOCAL_DATABASE_DIR
  ? path.resolve(process.env.LOCAL_DATABASE_DIR)
  : path.join(process.cwd(), ".data", "pglite");

/**
 * For scripts: brings the local database up to date, as the shop does on first use. A deployed
 * database is migrated only by `npm run db:migrate` with the owner login: the shop's own login
 * (scripts/app-role.sql) has no right to change tables, so other scripts leave it alone.
 */
export async function migrateIfLocal(connection: Connection): Promise<void> {
  if (connection.kind === "pglite") await connection.migrate();
}

/** For scripts: the configured database (DATABASE_URL unless another address is given), or the local one. */
export function connectFromEnv(
  url: string | undefined = process.env.DATABASE_URL,
): Connection {
  if (url)
    return connectPostgres(url, Number(process.env.DATABASE_POOL_MAX ?? 5));
  if (process.env.NODE_ENV === "production")
    throw new Error("DATABASE_URL is required in production");
  return connectPglite(localDataDir);
}
