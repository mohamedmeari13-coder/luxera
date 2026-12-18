import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  char,
  check,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { at, createdAt, id, inList, localeCheck, updatedAt } from "./_shared";
import { countries, currencies } from "./geo";

/*
 * People. Customers and staff are both `users`; staff also have an `admin_users` row with roles.
 * users / user_sessions / user_accounts / verifications / two_factors follow the field names of the
 * auth library (Better Auth, phase C), so it can use these tables directly.
 */

export const userStatuses = [
  "active",
  "suspended",
  "deletion_requested",
  "deleted",
] as const;

export const users = pgTable(
  "users",
  {
    id: id(),
    email: text("email").notNull(),
    emailVerified: boolean("email_verified").notNull().default(false),
    name: text("name").notNull().default(""),
    image: text("image"),
    status: text("status", { enum: userStatuses }).notNull().default("active"),
    preferredLocale: text("preferred_locale"),
    preferredCurrency: char("preferred_currency", { length: 3 }).references(
      () => currencies.code,
    ),
    twoFactorEnabled: boolean("two_factor_enabled").notNull().default(false),
    deletionRequestedAt: at("deletion_requested_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("users_email_key").on(t.email),
    check("users_email_lowercase", sql`email = lower(email)`),
    check("users_status_check", inList("status", userStatuses)),
    check(
      "users_locale_check",
      sql`preferred_locale IS NULL OR ${localeCheck("preferred_locale")}`,
    ),
  ],
);

/** Signed-in devices. Listing and ending them is the "devices" page of the account. */
export const userSessions = pgTable(
  "user_sessions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: text("token").notNull(),
    expiresAt: at("expires_at").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("user_sessions_token_key").on(t.token),
    index("user_sessions_user_idx").on(t.userId),
  ],
);

/** Ways to sign in: password ("credential") or a social provider. Passwords are argon2id hashes. */
export const userAccounts = pgTable(
  "user_accounts",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    providerId: text("provider_id").notNull(),
    accountId: text("account_id").notNull(),
    password: text("password"),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: at("access_token_expires_at"),
    refreshTokenExpiresAt: at("refresh_token_expires_at"),
    scope: text("scope"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("user_accounts_provider_account_key").on(
      t.providerId,
      t.accountId,
    ),
    index("user_accounts_user_idx").on(t.userId),
  ],
);

/** One-time tokens: email verification, password reset, sign-in codes. Stored hashed by the auth layer. */
export const verifications = pgTable(
  "verifications",
  {
    id: id(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: at("expires_at").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("verifications_identifier_idx").on(t.identifier),
    index("verifications_expires_idx").on(t.expiresAt),
  ],
);

/**
 * Authenticator-app secrets, encrypted with the server's AUTH_SECRET (AES-256-GCM), and the
 * SHA-256 hashes of unused backup codes (a JSON list). A secret counts only once confirmed with a
 * code; the last 30-second step used is kept so a code cannot be used twice.
 */
export const twoFactors = pgTable(
  "two_factors",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    confirmedAt: at("confirmed_at"),
    lastUsedStep: bigint("last_used_step", { mode: "number" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("two_factors_user_key").on(t.userId)],
);

export const customerProfiles = pgTable(
  "customer_profiles",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    firstName: text("first_name"),
    lastName: text("last_name"),
    phone: text("phone"),
    phoneVerifiedAt: at("phone_verified_at"),
    birthDate: date("birth_date"),
    loyaltyPoints: integer("loyalty_points").notNull().default(0),
    referralCode: text("referral_code"),
    referredByUserId: uuid("referred_by_user_id").references(
      (): AnyPgColumn => users.id,
      { onDelete: "set null" },
    ),
    /** Notes written by staff. Never shown to the customer. */
    staffNotes: text("staff_notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("customer_profiles_points_nonnegative", sql`loyalty_points >= 0`),
    check(
      "customer_profiles_phone_e164",
      sql`phone IS NULL OR phone ~ '^\\+[1-9][0-9]{6,14}$'`,
    ),
    uniqueIndex("customer_profiles_referral_code_key").on(t.referralCode),
  ],
);

/** Staff. A staff member always signs in with a second step (authenticator app). */
export const adminUsers = pgTable("admin_users", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  displayName: text("display_name").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  lastLoginAt: at("last_login_at"),
  createdByUserId: uuid("created_by_user_id").references(
    (): AnyPgColumn => users.id,
    { onDelete: "set null" },
  ),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const roles = pgTable(
  "roles",
  {
    id: id(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    /** Built-in roles cannot be deleted; their permissions can still be reviewed. */
    isSystem: boolean("is_system").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("roles_code_key").on(t.code),
    check("roles_code_format", sql`code ~ '^[a-z][a-z_]{1,40}$'`),
  ],
);

/** Permission codes such as "orders.refund". The list is defined in code (src/lib/auth/permissions.ts). */
export const permissions = pgTable("permissions", {
  code: text("code").primaryKey(),
  area: text("area").notNull(),
  description: text("description").notNull(),
});

export const rolePermissions = pgTable(
  "role_permissions",
  {
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    permissionCode: text("permission_code")
      .notNull()
      .references(() => permissions.code, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permissionCode] })],
);

export const adminUserRoles = pgTable(
  "admin_user_roles",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => adminUsers.userId, { onDelete: "cascade" }),
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    grantedByUserId: uuid("granted_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    grantedAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.roleId] }),
    index("admin_user_roles_role_idx").on(t.roleId),
  ],
);

export const adminSessionStages = ["second_step", "active"] as const;

/**
 * Staff sign-ins, kept apart from customer sessions: a staff cookie of its own, a short life (12
 * hours, or 2 hours without use), and "second_step" until the authenticator code is given.
 */
export const adminSessions = pgTable(
  "admin_sessions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    stage: text("stage", { enum: adminSessionStages }).notNull(),
    expiresAt: at("expires_at").notNull(),
    lastSeenAt: at("last_seen_at").notNull().defaultNow(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("admin_sessions_token_key").on(t.tokenHash),
    index("admin_sessions_user_idx").on(t.userId),
    check("admin_sessions_stage_check", inList("stage", adminSessionStages)),
  ],
);

/** Every staff sign-in attempt, kept for the security page and alerts. */
export const adminLoginHistory = pgTable(
  "admin_login_history",
  {
    id: id(),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    email: text("email").notNull(),
    succeeded: boolean("succeeded").notNull(),
    failureReason: text("failure_reason"),
    secondStepUsed: boolean("second_step_used").notNull().default(false),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
  },
  (t) => [
    index("admin_login_history_user_idx").on(t.userId, t.createdAt),
    index("admin_login_history_time_idx").on(t.createdAt),
  ],
);

export const addresses = pgTable(
  "addresses",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    label: text("label"),
    fullName: text("full_name").notNull(),
    company: text("company"),
    line1: text("line1").notNull(),
    line2: text("line2"),
    city: text("city").notNull(),
    region: text("region"),
    postalCode: text("postal_code"),
    countryCode: char("country_code", { length: 2 })
      .notNull()
      .references(() => countries.code),
    phone: text("phone"),
    isDefaultShipping: boolean("is_default_shipping").notNull().default(false),
    isDefaultBilling: boolean("is_default_billing").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("addresses_user_idx").on(t.userId),
    uniqueIndex("addresses_one_default_shipping")
      .on(t.userId)
      .where(sql`is_default_shipping`),
    uniqueIndex("addresses_one_default_billing")
      .on(t.userId)
      .where(sql`is_default_billing`),
  ],
);

/** What staff wrote about a customer (calls, emails, requests). Never shown to the customer. */
export const customerNotes = pgTable(
  "customer_notes",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    authorUserId: uuid("author_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("customer_notes_user_idx").on(t.userId, t.createdAt),
    check(
      "customer_notes_body_length",
      sql`char_length(body) BETWEEN 1 AND 2000`,
    ),
  ],
);
