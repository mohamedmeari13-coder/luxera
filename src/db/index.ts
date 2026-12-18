import "server-only";
import { env } from "@/lib/env";
import {
  connectPglite,
  connectPostgres,
  localDataDir,
  type Connection,
  type Database,
} from "./connect";

/*
 * The app's one database connection. Kept on globalThis so development reloads and Next's separate
 * server bundles share it: two PGlite instances on one folder would corrupt it.
 */
type Holder = { connection?: Connection; ready?: Promise<void> };
const holder = globalThis as typeof globalThis & { __luxeraDb?: Holder };
const state: Holder = (holder.__luxeraDb ??= {});

function connection(): Connection {
  if (!state.connection) {
    const settings = env();
    state.connection = settings.DATABASE_URL
      ? connectPostgres(settings.DATABASE_URL, settings.DATABASE_POOL_MAX)
      : connectPglite(localDataDir);
  }
  return state.connection;
}

/**
 * The database, ready to use. On the local database, migrations run on first use; a deployed server
 * runs them once before it starts (npm run db:migrate), never from a request.
 */
export async function getDb(): Promise<Database> {
  const current = connection();
  if (current.kind === "pglite") state.ready ??= current.migrate();
  await state.ready;
  return current.db;
}
