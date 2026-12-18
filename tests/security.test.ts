import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectPglite, type Connection } from "@/db/connect";
import * as s from "@/db/schema";
import { seedReferenceData } from "@/db/seed/reference";
import {
  completeDeletion,
  DeletionRefused,
  ordersOnTheirWay,
  pendingDeletionCount,
  requestDeletion,
} from "@/lib/account/deletion";
import { addCustomerNote, listCustomers } from "@/lib/admin/customers";
import { adjustPoints } from "@/lib/admin/rewards";
import { securityAlerts } from "@/lib/admin/security";
import {
  purgeServerErrors,
  recentServerErrors,
  recordServerError,
} from "@/lib/monitoring/errors";
import { alertStaff } from "@/lib/monitoring/staff-alerts";
import {
  breachCheckOn,
  passwordLeaked,
  timesLeaked,
} from "@/lib/auth/breached";
import {
  createSession,
  markEmailConfirmed,
  register,
  sessionCustomer,
} from "@/lib/auth/core";
import {
  backupCodesLeft,
  checkCode,
  confirmSetup,
  setupSecret,
  turnOffTwoStep,
  usesTwoStep,
} from "@/lib/auth/two-step";
import { verifyBotCheck } from "@/lib/security/bot-check";
import { botCheckConfig } from "@/lib/security/bot-check-config";
import { buildCsp } from "@/lib/security/csp";
import { countAttempt, isOverLimit } from "@/lib/security/rate-limit";
import { httpsUrl } from "@/lib/security/urls";
import { inviteStaff } from "@/lib/staff/core";
import { stepAt, totpCode } from "@/lib/staff/totp";

/*
 * Phase I: account security. Links from outside, the leaked-password check, customers' two-step
 * sign-in, and deleting an account.
 */

let connection: Connection;
let db: Connection["db"];
const meta = { ip: "203.0.113.9", userAgent: "test" };

beforeAll(async () => {
  connection = connectPglite();
  await connection.migrate();
  await seedReferenceData(connection.db);
  db = connection.db;
});

afterAll(async () => {
  await connection.close();
});

async function customer(email: string): Promise<string> {
  const made = await register(db, {
    email,
    password: "a long and quiet morning",
    firstName: "Noa",
    lastName: "Levi",
    locale: "en",
  });
  if (made.kind !== "created" && made.kind !== "renewed")
    throw new Error("not created");
  await markEmailConfirmed(db, made.userId);
  return made.userId;
}

describe("addresses from outside", () => {
  it("accept only plain https web addresses", () => {
    expect(httpsUrl("https://pay.example/session/1")).toBe(
      "https://pay.example/session/1",
    );
    for (const bad of [
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "data:text/html,<b>x</b>",
      "http://pay.example/",
      "https://user:pass@pay.example/",
      "//pay.example/",
      "/relative",
      `https://pay.example/${"a".repeat(2100)}`,
      42,
      null,
    ])
      expect(httpsUrl(bad)).toBeNull();
  });
});

describe("the bot check", () => {
  const answer =
    (body: unknown, status = 200) =>
    async () =>
      new Response(JSON.stringify(body), { status });

  it("stays off until both keys are set", () => {
    expect(botCheckConfig({})).toBeNull();
    expect(botCheckConfig({ TURNSTILE_SITE_KEY: "0x4AAA" })).toBeNull();
    expect(botCheckConfig({ TURNSTILE_SECRET_KEY: "0x4BBB" })).toBeNull();
    expect(
      botCheckConfig({
        TURNSTILE_SITE_KEY: " 0x4AAA ",
        TURNSTILE_SECRET_KEY: "0x4BBB",
      }),
    ).toEqual({ siteKey: "0x4AAA" });
  });

  it("lets Cloudflare's box show in a frame only when it is on", () => {
    expect(buildCsp({ nonce: "n", isDev: false })).toContain(
      "frame-src 'none'",
    );
    expect(buildCsp({ nonce: "n", isDev: false, botCheck: true })).toContain(
      "frame-src https://challenges.cloudflare.com;",
    );
  });

  it("asks Cloudflare with the secret, the token and the visitor's address", async () => {
    const asked: { url: string; body: Record<string, string> }[] = [];
    const result = await verifyBotCheck("token-1", {
      secret: "secret-1",
      ip: "203.0.113.9",
      action: "signin",
      fetcher: async (url, init) => {
        asked.push({ url, body: JSON.parse(String(init.body)) });
        return new Response(
          JSON.stringify({ success: true, action: "signin" }),
        );
      },
    });
    expect(result).toBe("passed");
    expect(asked[0]!.url).toBe(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    );
    expect(asked[0]!.body).toMatchObject({
      secret: "secret-1",
      response: "token-1",
      remoteip: "203.0.113.9",
    });
    expect(asked[0]!.body.idempotency_key).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("refuses a missing token, a failed visitor and a token made for another form", async () => {
    const options = { secret: "s", ip: null, action: "signin" };
    let called = false;
    expect(
      await verifyBotCheck("", {
        ...options,
        fetcher: async () => {
          called = true;
          return new Response("{}");
        },
      }),
    ).toBe("failed");
    expect(await verifyBotCheck(null, options)).toBe("failed");
    expect(called).toBe(false);
    for (const code of [
      "invalid-input-response",
      "timeout-or-duplicate",
      "missing-input-response",
    ])
      expect(
        await verifyBotCheck("t", {
          ...options,
          fetcher: answer({ success: false, "error-codes": [code] }),
        }),
      ).toBe("failed");
    expect(
      await verifyBotCheck("t", {
        ...options,
        fetcher: answer({ success: true, action: "register" }),
      }),
    ).toBe("failed");
  });

  it("lets the form through when the fault is ours or Cloudflare's", async () => {
    const options = { secret: "s", ip: null, action: "signin" };
    expect(
      await verifyBotCheck("t", {
        ...options,
        fetcher: answer(
          { success: false, "error-codes": ["invalid-input-secret"] },
          400,
        ),
      }),
    ).toBe("unavailable");
    expect(
      await verifyBotCheck("t", {
        ...options,
        fetcher: answer({ success: false, "error-codes": ["internal-error"] }),
      }),
    ).toBe("unavailable");
    expect(
      await verifyBotCheck("t", {
        ...options,
        fetcher: async () => {
          throw new Error("offline");
        },
      }),
    ).toBe("unavailable");
  });
});

describe("leaked passwords", () => {
  const hash = createHash("sha1")
    .update("password123", "utf8")
    .digest("hex")
    .toUpperCase();

  it("send only the first five characters of the hash, with padding", async () => {
    const asked: { url: string; headers: HeadersInit | undefined }[] = [];
    const times = await timesLeaked("password123", async (url, init) => {
      asked.push({ url, headers: init.headers });
      return new Response(
        `0018A45C4D1DEF81644B54AB7F969B88D65:1\r\n${hash.slice(5)}:2413945\r\nFFFFF00000000000000000000000000000000:0`,
      );
    });
    expect(times).toBe(2413945);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.url).toBe(
      `https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`,
    );
    expect(asked[0]!.url).not.toContain(hash.slice(5));
    expect(asked[0]!.headers).toMatchObject({ "Add-Padding": "true" });
  });

  it("treat a padding line (count 0) and a missing hash as not leaked", async () => {
    const padded = await timesLeaked(
      "password123",
      async () => new Response(`${hash.slice(5)}:0\nABC:3`),
    );
    expect(padded).toBe(0);
    const absent = await timesLeaked(
      "a long and quiet morning",
      async () => new Response("0018A45C4D1DEF81644B54AB7F969B88D65:1"),
    );
    expect(absent).toBe(0);
  });

  it("never refuse a password when the service does not answer", async () => {
    const down = async () => {
      throw new Error("offline");
    };
    expect(await timesLeaked("password123", down)).toBeNull();
    expect(
      await timesLeaked(
        "password123",
        async () => new Response("", { status: 503 }),
      ),
    ).toBeNull();
    expect(
      await passwordLeaked("password123", down, { APP_ENV: "production" }),
    ).toBe(false);
  });

  it("are checked when deployed, not on a developer machine, unless set", async () => {
    expect(breachCheckOn({ APP_ENV: "production" })).toBe(true);
    expect(breachCheckOn({ APP_ENV: "staging" })).toBe(true);
    expect(breachCheckOn({ APP_ENV: "local" })).toBe(false);
    expect(breachCheckOn({})).toBe(false);
    expect(
      breachCheckOn({ APP_ENV: "production", PASSWORD_BREACH_CHECK: "off" }),
    ).toBe(false);
    expect(
      breachCheckOn({ APP_ENV: "local", PASSWORD_BREACH_CHECK: "on" }),
    ).toBe(true);
    let called = false;
    const leaked = await passwordLeaked(
      "password123",
      async () => {
        called = true;
        return new Response(`${hash.slice(5)}:5`);
      },
      { APP_ENV: "local" },
    );
    expect(leaked).toBe(false);
    expect(called).toBe(false);
    expect(
      await passwordLeaked(
        "password123",
        async () => new Response(`${hash.slice(5)}:5`),
        { APP_ENV: "production" },
      ),
    ).toBe(true);
  });
});

describe("customers' two-step sign-in", () => {
  it("keeps one key until it is confirmed, then gives ten backup codes once", async () => {
    const id = await customer("two.step@example.com");
    expect(await usesTwoStep(db, id)).toBe(false);
    const first = await setupSecret(db, id, "LUXÉRA", "two.step@example.com");
    const again = await setupSecret(db, id, "LUXÉRA", "two.step@example.com");
    expect(first?.secret).toBeTruthy();
    expect(again?.secret).toBe(first?.secret);
    expect(first?.uri).toMatch(
      /^otpauth:\/\/totp\/LUX%C3%89RA%3Atwo.step%40example.com\?/,
    );
    // The secret is stored encrypted, never as it is shown.
    const [row] = await db
      .select({ secret: s.twoFactors.secret })
      .from(s.twoFactors)
      .where(eq(s.twoFactors.userId, id));
    expect(row?.secret).not.toContain(first!.secret);

    const now = Date.now();
    expect(await confirmSetup(db, id, "000000", now)).toBeNull();
    const codes = await confirmSetup(
      db,
      id,
      totpCode(first!.secret, stepAt(now)),
      now,
    );
    expect(codes).toHaveLength(10);
    expect(await usesTwoStep(db, id)).toBe(true);
    expect(await backupCodesLeft(db, id)).toBe(10);
    expect(await setupSecret(db, id, "LUXÉRA", "x")).toBeNull();
    const [user] = await db
      .select({ on: s.users.twoFactorEnabled })
      .from(s.users)
      .where(eq(s.users.id, id));
    expect(user?.on).toBe(true);
  });

  it("accepts each app code once and each backup code once", async () => {
    const id = await customer("codes@example.com");
    const set = await setupSecret(db, id, "LUXÉRA", "codes@example.com");
    const start = Date.now();
    const codes = (await confirmSetup(
      db,
      id,
      totpCode(set!.secret, stepAt(start)),
      start,
    ))!;
    const later = start + 60_000;
    const code = totpCode(set!.secret, stepAt(later));
    expect(await checkCode(db, id, code, later)).toEqual({
      accepted: true,
      usedBackup: false,
    });
    expect((await checkCode(db, id, code, later)).accepted).toBe(false);
    // An older code, or one far from now, is refused.
    expect(
      (await checkCode(db, id, totpCode(set!.secret, stepAt(start)), later))
        .accepted,
    ).toBe(false);
    const backup = codes[3]!;
    expect(
      await checkCode(db, id, backup.toUpperCase().replace("-", " "), later),
    ).toEqual({ accepted: true, usedBackup: true });
    expect((await checkCode(db, id, backup, later)).accepted).toBe(false);
    expect(await backupCodesLeft(db, id)).toBe(9);
  });

  it("switches off and starts over with a new key", async () => {
    const id = await customer("off@example.com");
    const set = await setupSecret(db, id, "LUXÉRA", "off@example.com");
    const now = Date.now();
    await confirmSetup(db, id, totpCode(set!.secret, stepAt(now)), now);
    await turnOffTwoStep(db, id);
    expect(await usesTwoStep(db, id)).toBe(false);
    expect((await checkCode(db, id, "123456")).accepted).toBe(false);
    const fresh = await setupSecret(db, id, "LUXÉRA", "off@example.com");
    expect(fresh?.secret).not.toBe(set?.secret);
  });

  it("leaves a staff member's authenticator to the panel", async () => {
    const [role] = await db.select({ id: s.roles.id }).from(s.roles).limit(1);
    const { userId } = await inviteStaff(db, {
      email: "staff.shopper@example.com",
      displayName: "Staff shopper",
      roleIds: [role!.id],
      actorUserId: null,
    });
    expect(await setupSecret(db, userId, "LUXÉRA", "x")).toBeNull();
    await expect(turnOffTwoStep(db, userId)).rejects.toThrow(/panel/);
  });
});

describe("attempt limits", () => {
  it("say how many tries are left", async () => {
    const first = await countAttempt(db, "test:remaining", 3, 600);
    expect(first).toMatchObject({ allowed: true, remaining: 2 });
    await countAttempt(db, "test:remaining", 3, 600);
    const third = await countAttempt(db, "test:remaining", 3, 600);
    expect(third).toMatchObject({ allowed: true, remaining: 0 });
    const fourth = await countAttempt(db, "test:remaining", 3, 600);
    expect(fourth).toMatchObject({ allowed: false, remaining: 0 });
    expect(await isOverLimit(db, "test:remaining", 3)).toMatchObject({
      allowed: false,
      remaining: 0,
    });
  });
});

describe("deleting an account", () => {
  async function order(userId: string, number: string, status: string) {
    await db.insert(s.orders).values({
      number,
      userId,
      email: "leaving@example.com",
      locale: "en",
      marketCode: "IL",
      currencyCode: "ILS",
      status: status as "processing",
      subtotalMinor: 10_000,
      totalMinor: 10_000,
      pricesIncludeTax: true,
      baseCurrencyCode: "ILS",
    });
  }

  it("closes the account at once, then erases it once no order is on its way", async () => {
    const id = await customer("leaving@example.com");
    const token = await createSession(db, id, meta);
    await db.insert(s.addresses).values({
      userId: id,
      fullName: "Noa Levi",
      line1: "Herzl 1",
      city: "Tel Aviv",
      postalCode: "6100000",
      countryCode: "IL",
    });
    await db
      .update(s.customerProfiles)
      .set({ phone: "+972501234567" })
      .where(eq(s.customerProfiles.userId, id));
    await db.insert(s.notificationPreferences).values({
      userId: id,
      channel: "email",
      purpose: "marketing",
      isEnabled: true,
      consentAt: new Date(),
      consentSource: "account",
    });
    await order(id, "LX-DEL2A3", "processing");

    // Erasing is refused before the customer asks.
    await expect(completeDeletion(db, id, id)).rejects.toThrow(DeletionRefused);

    await requestDeletion(db, id);
    expect(await sessionCustomer(db, token)).toBeNull();
    const [closed] = await db
      .select({ status: s.users.status, at: s.users.deletionRequestedAt })
      .from(s.users)
      .where(eq(s.users.id, id));
    expect(closed?.status).toBe("deletion_requested");
    expect(closed?.at).toBeInstanceOf(Date);
    const [offers] = await db
      .select({ on: s.notificationPreferences.isEnabled })
      .from(s.notificationPreferences)
      .where(
        and(
          eq(s.notificationPreferences.userId, id),
          eq(s.notificationPreferences.purpose, "marketing"),
        ),
      );
    expect(offers?.on).toBe(false);
    expect(await pendingDeletionCount(db)).toBe(1);
    const listed = await listCustomers(db, { segment: "deletion" });
    expect(listed.rows.map((row) => row.id)).toEqual([id]);
    // Asking twice changes nothing.
    await expect(requestDeletion(db, id)).rejects.toThrow(DeletionRefused);

    // An order on its way holds the erasing back: the customer still needs its messages.
    expect(await ordersOnTheirWay(db, id)).toEqual(["LX-DEL2A3"]);
    await expect(completeDeletion(db, id, id)).rejects.toThrow(/LX-DEL2A3/);
    await db
      .update(s.orders)
      .set({ status: "delivered" })
      .where(eq(s.orders.number, "LX-DEL2A3"));

    await completeDeletion(db, id, id);
    const [gone] = await db
      .select({
        email: s.users.email,
        name: s.users.name,
        status: s.users.status,
      })
      .from(s.users)
      .where(eq(s.users.id, id));
    expect(gone).toEqual({
      email: `deleted-${id}@deleted.invalid`,
      name: "",
      status: "deleted",
    });
    const [profile] = await db
      .select({
        first: s.customerProfiles.firstName,
        phone: s.customerProfiles.phone,
      })
      .from(s.customerProfiles)
      .where(eq(s.customerProfiles.userId, id));
    expect(profile).toEqual({ first: null, phone: null });
    expect(
      await db.select().from(s.addresses).where(eq(s.addresses.userId, id)),
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(s.userAccounts)
        .where(eq(s.userAccounts.userId, id)),
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(s.notificationPreferences)
        .where(eq(s.notificationPreferences.userId, id)),
    ).toHaveLength(0);
    // The order stays, for the tax records.
    const kept = await db
      .select({ number: s.orders.number })
      .from(s.orders)
      .where(eq(s.orders.userId, id));
    expect(kept).toEqual([{ number: "LX-DEL2A3" }]);
    const [logged] = await db
      .select({ action: s.auditLogs.action })
      .from(s.auditLogs)
      .where(
        and(
          eq(s.auditLogs.entityId, id),
          eq(s.auditLogs.action, "customer.deleted"),
        ),
      );
    expect(logged?.action).toBe("customer.deleted");
    // The erased account leaves the usual lists.
    expect(
      (await listCustomers(db, {})).rows.some((row) => row.id === id),
    ).toBe(false);
    expect(
      (await listCustomers(db, { segment: "deleted" })).rows.map(
        (row) => row.id,
      ),
    ).toContain(id);
    expect(await pendingDeletionCount(db)).toBe(0);
    // Nothing new is kept about an erased customer.
    await expect(
      addCustomerNote(db, id, "Called about a ring", id),
    ).rejects.toThrow(/erased/);
    await expect(
      adjustPoints(db, { userId: id, points: 50, note: "Sorry" }, id),
    ).rejects.toThrow(/points are closed/);
  });
});

describe("watching for problems", () => {
  const route = { routePath: "/[locale]/bag", routeType: "render" };

  it("records a server error without the visitor's details", async () => {
    const error = Object.assign(
      new Error("Could not load the bag of dana@example.com"),
      { digest: "123456789" },
    );
    expect(
      await recordServerError(
        db,
        error,
        {
          path: "/en/bag?token=secret-token&email=dana%40example.com",
          method: "GET",
        },
        route,
      ),
    ).toBe(true);
    const [row] = await recentServerErrors(db, 1);
    expect(row).toMatchObject({
      method: "GET",
      path: "/en/bag",
      route: "/[locale]/bag",
      kind: "render",
      message: "Error: Could not load the bag of [email]",
      digest: "123456789",
    });
    expect(JSON.stringify(row)).not.toContain("secret-token");
    // Recording never throws, even for something that is not an Error.
    expect(
      await recordServerError(
        db,
        undefined,
        { path: "/", method: "GET" },
        route,
      ),
    ).toBe(true);
  });

  it("raises a red alert for server problems and failed card payments", async () => {
    const alerts = await securityAlerts(db);
    const errors = alerts.find((alert) => alert.key === "server-errors");
    expect(errors?.tone).toBe("garnet");
    expect(errors?.text).toMatch(/^2 server problems/);

    const [order] = await db
      .insert(s.orders)
      .values({
        number: "LX-CRD7K9",
        email: "cards@example.com",
        locale: "en",
        marketCode: "IL",
        currencyCode: "ILS",
        subtotalMinor: 50_000,
        totalMinor: 50_000,
        pricesIncludeTax: true,
        baseCurrencyCode: "ILS",
      })
      .returning({ id: s.orders.id });
    for (let i = 1; i <= 3; i += 1)
      await db.insert(s.payments).values({
        orderId: order!.id,
        provider: "tranzila",
        environment: "test",
        status: "failed",
        amountMinor: 50_000,
        currencyCode: "ILS",
        idempotencyKey: `card-test-${i}`,
        attempt: i,
      });
    const after = await securityAlerts(db);
    const onOrder = after.find(
      (alert) => alert.key === "payments-failed-orders",
    );
    expect(onOrder?.tone).toBe("topaz");
    expect(onOrder?.text).toContain("LX-CRD7K9 (3)");
    // Ten in a day turn it red.
    expect(after.some((alert) => alert.key === "payments-failed")).toBe(false);
  });

  it("emails each red alert to the staff who can see Security, once a day", async () => {
    const now = new Date();
    const [person] = await db
      .select({ userId: s.adminUsers.userId })
      .from(s.adminUsers)
      .limit(1);
    await db
      .update(s.adminUsers)
      .set({ isActive: true })
      .where(eq(s.adminUsers.userId, person!.userId));
    await db
      .update(s.users)
      .set({ status: "active" })
      .where(eq(s.users.id, person!.userId));
    const [role] = await db
      .select({ roleId: s.adminUserRoles.roleId })
      .from(s.adminUserRoles)
      .where(eq(s.adminUserRoles.userId, person!.userId));
    await db
      .insert(s.rolePermissions)
      .values({ roleId: role!.roleId, permissionCode: "security.view" })
      .onConflictDoNothing();

    expect(await alertStaff(db, false, now)).toBe(0);
    const first = await alertStaff(db, true, now);
    expect(first).toBeGreaterThanOrEqual(1);
    expect(await alertStaff(db, true, now)).toBe(0);
    const queued = await db
      .select({
        template: s.notifications.template,
        locale: s.notifications.locale,
        payload: s.notifications.payload,
      })
      .from(s.notifications)
      .where(eq(s.notifications.template, "staffAlert"));
    expect(queued).toHaveLength(first);
    expect(queued[0]!.locale).toBe("en");
    expect(JSON.stringify(queued[0]!.payload)).toContain("server problem");
  });

  it("forgets server errors after 30 days", async () => {
    const later = new Date(Date.now() + 31 * 86_400_000);
    expect(await purgeServerErrors(db, later)).toBe(2);
    expect(await recentServerErrors(db)).toHaveLength(0);
  });
});
