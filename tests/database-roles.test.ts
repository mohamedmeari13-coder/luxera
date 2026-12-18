import { readFileSync } from "node:fs";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectPglite, type Connection } from "@/db/connect";
import * as s from "@/db/schema";
import { seedReferenceData } from "@/db/seed/reference";
import {
  purgeServerErrors,
  recordServerError,
  recentServerErrors,
} from "@/lib/monitoring/errors";

/*
 * scripts/app-role.sql and scripts/backup-role.sql, applied to a fresh database by its owner. Then
 * the tests run as the shop's own login (luxera_app), which must be able to do the shop's daily work
 * and nothing more, and as the backup login (luxera_backup), which may only read.
 */
let connection: Connection;
const db = () => connection.db;

async function rejects(promise: Promise<unknown>, pattern: RegExp) {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught, "expected the database to refuse").toBeDefined();
  const text = `${String(caught)} ${String((caught as { cause?: unknown }).cause ?? "")}`;
  expect(text).toMatch(pattern);
}

async function applySqlFile(name: string) {
  const file = readFileSync(path.join(process.cwd(), "scripts", name), "utf8");
  const statements = file
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n")
    .split(";")
    .map((statement) => statement.trim())
    .filter(Boolean);
  for (const statement of statements) await db().execute(sql.raw(statement));
}

beforeAll(async () => {
  connection = connectPglite();
  await connection.migrate();
  // In the provider's console the login gets a password; a role without one is enough here.
  await db().execute(sql`CREATE ROLE luxera_app NOLOGIN`);
  await db().execute(sql`CREATE ROLE luxera_backup NOLOGIN`);
  for (const file of ["app-role.sql", "backup-role.sql"]) {
    await applySqlFile(file);
    await applySqlFile(file); // running it again changes nothing
  }
  await db().execute(sql`SET ROLE luxera_app`);
});

afterAll(async () => {
  await connection.close();
});

describe("the shop's own database login", () => {
  it("is the login in use", async () => {
    const result = (await db().execute(
      sql`select current_user as who`,
    )) as unknown as { rows: Array<{ who: string }> };
    expect(result.rows[0]?.who).toBe("luxera_app");
  });

  it("does the daily work: adds, reads, changes and removes rows", async () => {
    await seedReferenceData(db());
    await seedReferenceData(db());
    const now = new Date();
    await recordServerError(
      db(),
      new Error("probe"),
      { path: "/en/probe", method: "GET" },
      { routePath: "/[locale]/probe", routeType: "render" },
      new Date(now.getTime() - 40 * 86_400_000),
    );
    expect(await recentServerErrors(db())).toHaveLength(1);
    expect(await purgeServerErrors(db(), now)).toBe(1);
    await db()
      .update(s.systemSettings)
      .set({ value: { probe: true } })
      .where(eq(s.systemSettings.key, "probe"));
  });

  it("adds to the audit log and reads it, but can't change or remove an entry", async () => {
    await db()
      .insert(s.auditLogs)
      .values({ actorType: "system", action: "probe.written" });
    const rows = await db()
      .select()
      .from(s.auditLogs)
      .where(eq(s.auditLogs.action, "probe.written"));
    expect(rows).toHaveLength(1);
    await rejects(
      db()
        .update(s.auditLogs)
        .set({ action: "probe.rewritten" })
        .where(eq(s.auditLogs.action, "probe.written")),
      /permission denied for table audit_logs/,
    );
    await rejects(
      db().delete(s.auditLogs).where(eq(s.auditLogs.action, "probe.written")),
      /permission denied for table audit_logs/,
    );
    await rejects(
      db().execute(sql`TRUNCATE audit_logs`),
      /permission denied for table audit_logs/,
    );
  });

  it("can't remove or rewrite the payment trail", async () => {
    await rejects(
      db().execute(sql`DELETE FROM payment_events`),
      /permission denied for table payment_events/,
    );
    await rejects(
      db().execute(sql`UPDATE payment_events SET created_at = now()`),
      /permission denied for table payment_events/,
    );
  });

  it("can't switch off the triggers that guard the evidence", async () => {
    await rejects(
      db().execute(
        sql`ALTER TABLE audit_logs DISABLE TRIGGER audit_logs_no_update`,
      ),
      /must be owner of table audit_logs/,
    );
  });

  it("can't create, change or drop tables", async () => {
    await rejects(
      db().execute(sql`CREATE TABLE probe (id int)`),
      /permission denied for schema public/,
    );
    await rejects(
      db().execute(sql`ALTER TABLE orders ADD COLUMN probe int`),
      /must be owner of table orders/,
    );
    await rejects(
      db().execute(sql`DROP TABLE products CASCADE`),
      /must be owner of table products/,
    );
    await rejects(
      db().execute(sql`TRUNCATE orders CASCADE`),
      /permission denied for table orders/,
    );
  });

  it("can't read or change the migration history", async () => {
    await rejects(
      db().execute(sql`SELECT * FROM drizzle.__drizzle_migrations`),
      /permission denied for schema drizzle/,
    );
  });

  it("leaves migrations to the owner login, which still runs them", async () => {
    await db().execute(sql`RESET ROLE`);
    await connection.migrate();
    await db().execute(sql`SET ROLE luxera_app`);
  });
});

describe("the backup login", () => {
  it("reads every table, the migration history included, and changes nothing", async () => {
    await db().execute(sql`RESET ROLE`);
    const tables = (await db().execute(
      sql`select schemaname, tablename from pg_tables where schemaname in ('public', 'drizzle')`,
    )) as unknown as { rows: Array<{ schemaname: string; tablename: string }> };
    expect(tables.rows.length).toBeGreaterThan(40);
    await db().execute(sql`SET ROLE luxera_backup`);
    try {
      for (const { schemaname, tablename } of tables.rows)
        await db().execute(
          sql.raw(`SELECT * FROM "${schemaname}"."${tablename}" LIMIT 1`),
        );
      await rejects(
        db().insert(s.auditLogs).values({ actorType: "system", action: "x" }),
        /permission denied for table audit_logs/,
      );
      await rejects(
        db().execute(sql`DELETE FROM orders`),
        /permission denied for table orders/,
      );
      await rejects(
        db().execute(sql`UPDATE system_settings SET value = '{}'::jsonb`),
        /permission denied for table system_settings/,
      );
    } finally {
      await db().execute(sql`RESET ROLE`);
    }
  });
});
