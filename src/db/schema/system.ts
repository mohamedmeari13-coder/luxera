import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { at, createdAt, inList, updatedAt } from "./_shared";
import { users } from "./identity";

export const actorTypes = ["admin", "customer", "system", "provider"] as const;

/**
 * Who did what, when, from where. Rows cannot be changed once written (a trigger rejects UPDATE);
 * old rows are removed only by the retention job (docs/database.md).
 */
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: bigint("id", { mode: "number" })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    actorType: text("actor_type", { enum: actorTypes }).notNull(),
    action: text("action").notNull(),
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    changes: jsonb("changes").$type<{
      before?: Record<string, unknown>;
      after?: Record<string, unknown>;
    }>(),
    createdAt: createdAt(),
  },
  (t) => [
    index("audit_logs_entity_idx").on(t.entityType, t.entityId, t.createdAt),
    index("audit_logs_actor_idx").on(t.actorUserId, t.createdAt),
    index("audit_logs_time_idx").on(t.createdAt),
    check("audit_logs_actor_type_check", inList("actor_type", actorTypes)),
  ],
);

/** Store settings edited in the admin panel (brand name, contact, policies' figures). Never secrets. */
export const systemSettings = pgTable("system_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedByUserId: uuid("updated_by_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  updatedAt: updatedAt(),
});

export const jobStatuses = [
  "queued",
  "running",
  "succeeded",
  "failed",
  "dead",
] as const;

/**
 * Background work in Postgres (no extra queue service): sending messages, syncing tracking,
 * expiring unpaid orders. Workers take rows with FOR UPDATE SKIP LOCKED, so two never take the same job.
 */
export const jobs = pgTable(
  "jobs",
  {
    id: bigint("id", { mode: "number" })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    queue: text("queue").notNull().default("default"),
    kind: text("kind").notNull(),
    payload: jsonb("payload")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    status: text("status", { enum: jobStatuses }).notNull().default("queued"),
    attempts: smallint("attempts").notNull().default(0),
    maxAttempts: smallint("max_attempts").notNull().default(5),
    runAt: at("run_at").notNull().defaultNow(),
    lockedAt: at("locked_at"),
    lockedBy: text("locked_by"),
    lastError: text("last_error"),
    dedupeKey: text("dedupe_key"),
    createdAt: createdAt(),
    finishedAt: at("finished_at"),
  },
  (t) => [
    index("jobs_ready_idx").on(t.queue, t.status, t.runAt),
    uniqueIndex("jobs_dedupe_key").on(t.dedupeKey),
    check("jobs_status_check", inList("status", jobStatuses)),
  ],
);

/** Fixed-window counters for request limits (sign-in, checkout, contact form), shared by all servers. */
export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").primaryKey(),
    count: integer("count").notNull().default(0),
    windowStartedAt: at("window_started_at").notNull().defaultNow(),
    expiresAt: at("expires_at").notNull(),
  },
  (t) => [
    index("rate_limits_expires_idx").on(t.expiresAt),
    check("rate_limits_count_nonnegative", sql`count >= 0`),
  ],
);

/**
 * Server errors (a page, a form or an API address failing), for the Security page and the staff
 * alert. Never the query string or the visitor's details: only the address's path and the error's
 * message. Kept 30 days; at most 500 an hour are written, so a flood cannot fill the database.
 */
export const serverErrors = pgTable(
  "server_errors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    method: text("method").notNull(),
    path: text("path").notNull(),
    route: text("route").notNull(),
    kind: text("kind").notNull(),
    message: text("message").notNull(),
    /** Next.js's reference for the error, shown to the visitor on the error page. */
    digest: text("digest"),
    createdAt: createdAt(),
  },
  (t) => [index("server_errors_created_idx").on(t.createdAt)],
);
