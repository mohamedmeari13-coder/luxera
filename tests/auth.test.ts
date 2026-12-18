import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectPglite, type Connection } from "@/db/connect";
import * as s from "@/db/schema";
import { seedReferenceData } from "@/db/seed/reference";
import * as auth from "@/lib/auth/core";
import {
  hashPassword,
  needsRehash,
  passwordProblem,
  verifyPassword,
} from "@/lib/auth/password";
import {
  clearLimit,
  countAttempt,
  isOverLimit,
} from "@/lib/security/rate-limit";

let connection: Connection;
const meta = { ip: "203.0.113.9", userAgent: "vitest" };

beforeAll(async () => {
  connection = connectPglite();
  await connection.migrate();
  await seedReferenceData(connection.db);
});

afterAll(async () => {
  await connection.close();
});

describe("passwords", () => {
  it("hashes with a salt and checks in both directions", async () => {
    const first = await hashPassword("velvet morning 42");
    const second = await hashPassword("velvet morning 42");
    expect(first).toMatch(/^scrypt\$15\$8\$3\$/);
    expect(first).not.toBe(second);
    expect(await verifyPassword("velvet morning 42", first)).toBe(true);
    expect(await verifyPassword("velvet morning 43", first)).toBe(false);
    expect(await verifyPassword("anything", "not-a-hash")).toBe(false);
    expect(needsRehash(first)).toBe(false);
    expect(needsRehash("scrypt$14$8$1$AAAA$AAAA")).toBe(true);
  });

  it("refuses only short, overlong, well-known and email-based passwords", () => {
    expect(passwordProblem("short")).toBe("tooShort");
    expect(passwordProblem("x".repeat(129))).toBe("tooLong");
    expect(passwordProblem("Password123")).toBe("common");
    expect(passwordProblem("aaaaaaaaaa")).toBe("common");
    expect(passwordProblem("dana.levi-2026!", "dana.levi@example.com")).toBe(
      "containsEmail",
    );
    expect(passwordProblem("quiet harbour lamps")).toBeNull();
    expect(passwordProblem("שמש על הים בבוקר")).toBeNull();
  });
});

describe("accounts", () => {
  it("cannot be used until the email is confirmed", async () => {
    const result = await auth.register(connection.db, {
      email: "  Noa@Example.com ",
      password: "quiet harbour lamps",
      firstName: "Noa",
      lastName: "Cohen",
      locale: "he",
    });
    expect(result.kind).toBe("created");
    expect(
      await auth.checkPassword(
        connection.db,
        "noa@example.com",
        "quiet harbour lamps",
      ),
    ).toEqual({ kind: "unconfirmed", userId: result.userId });
    expect(
      (
        await auth.checkPassword(
          connection.db,
          "noa@example.com",
          "wrong words here",
        )
      ).kind,
    ).toBe("wrong");
    expect(
      (
        await auth.checkPassword(
          connection.db,
          "nobody@example.com",
          "quiet harbour lamps",
        )
      ).kind,
    ).toBe("wrong");
    await auth.markEmailConfirmed(connection.db, result.userId);
    expect(
      await auth.checkPassword(
        connection.db,
        "NOA@example.com",
        "quiet harbour lamps",
      ),
    ).toEqual({ kind: "ok", userId: result.userId });
  });

  it("never changes a confirmed account from the sign-up form", async () => {
    const again = await auth.register(connection.db, {
      email: "noa@example.com",
      password: "a different password",
      firstName: "Someone",
      lastName: "Else",
      locale: "en",
    });
    expect(again.kind).toBe("exists");
    expect(
      (
        await auth.checkPassword(
          connection.db,
          "noa@example.com",
          "quiet harbour lamps",
        )
      ).kind,
    ).toBe("ok");
    expect(
      (
        await auth.checkPassword(
          connection.db,
          "noa@example.com",
          "a different password",
        )
      ).kind,
    ).toBe("wrong");
  });

  it("lets an unconfirmed sign-up be started again", async () => {
    const first = await auth.register(connection.db, {
      email: "maya@example.com",
      password: "first try words",
      firstName: "Maya",
      lastName: "A",
      locale: "ar",
    });
    const second = await auth.register(connection.db, {
      email: "maya@example.com",
      password: "second try words",
      firstName: "Maya",
      lastName: "B",
      locale: "ar",
    });
    expect(second).toEqual({ kind: "renewed", userId: first.userId });
    expect(
      (
        await auth.checkPassword(
          connection.db,
          "maya@example.com",
          "second try words",
        )
      ).kind,
    ).toBe("unconfirmed");
    expect(
      (
        await auth.checkPassword(
          connection.db,
          "maya@example.com",
          "first try words",
        )
      ).kind,
    ).toBe("wrong");
  });

  it("refuses a suspended account with the same answer as a wrong password", async () => {
    const { userId } = await auth.register(connection.db, {
      email: "closed@example.com",
      password: "closed account words",
      firstName: "C",
      lastName: "D",
      locale: "en",
    });
    await auth.markEmailConfirmed(connection.db, userId);
    await connection.db
      .update(s.users)
      .set({ status: "suspended" })
      .where(eq(s.users.id, userId));
    expect(
      (
        await auth.checkPassword(
          connection.db,
          "closed@example.com",
          "closed account words",
        )
      ).kind,
    ).toBe("wrong");
  });
});

describe("one-time links", () => {
  it("work once, and a newer link replaces an older one", async () => {
    const [user] = await connection.db
      .select({ id: s.users.id })
      .from(s.users)
      .where(eq(s.users.email, "noa@example.com"));
    const older = await auth.issueLinkToken(
      connection.db,
      "reset",
      user!.id,
      30,
    );
    const newer = await auth.issueLinkToken(
      connection.db,
      "reset",
      user!.id,
      30,
    );
    expect(await auth.linkTokenIsValid(connection.db, "reset", older)).toBe(
      false,
    );
    expect(await auth.linkTokenIsValid(connection.db, "reset", newer)).toBe(
      true,
    );
    expect(
      await auth.consumeLinkToken(connection.db, "verify", newer),
    ).toBeNull();
    expect(await auth.consumeLinkToken(connection.db, "reset", newer)).toBe(
      user!.id,
    );
    expect(
      await auth.consumeLinkToken(connection.db, "reset", newer),
    ).toBeNull();
  });

  it("stop working when they expire, and are stored only as hashes", async () => {
    const [user] = await connection.db
      .select({ id: s.users.id })
      .from(s.users)
      .where(eq(s.users.email, "noa@example.com"));
    const expired = await auth.issueLinkToken(
      connection.db,
      "verify",
      user!.id,
      0,
    );
    expect(
      await auth.consumeLinkToken(connection.db, "verify", expired),
    ).toBeNull();
    const live = await auth.issueLinkToken(
      connection.db,
      "verify",
      user!.id,
      60,
    );
    const rows = await connection.db.select().from(s.verifications);
    expect(
      rows.some(
        (row) => row.identifier.includes(live) || row.value.includes(live),
      ),
    ).toBe(false);
    expect(
      await auth.consumeLinkToken(connection.db, "verify", "short"),
    ).toBeNull();
  });
});

describe("sessions", () => {
  it("find the customer from the cookie value and end on sign-out", async () => {
    const [user] = await connection.db
      .select({ id: s.users.id })
      .from(s.users)
      .where(eq(s.users.email, "noa@example.com"));
    const token = await auth.createSession(connection.db, user!.id, meta);
    const found = await auth.sessionCustomer(connection.db, token);
    expect(found?.customer).toMatchObject({
      email: "noa@example.com",
      firstName: "Noa",
      lastName: "Cohen",
      emailVerified: true,
    });
    const stored = await connection.db
      .select({ token: s.userSessions.token })
      .from(s.userSessions);
    expect(stored.some((row) => row.token === token)).toBe(false);
    await auth.endSession(connection.db, token);
    expect(await auth.sessionCustomer(connection.db, token)).toBeNull();
    expect(await auth.sessionCustomer(connection.db, "not a token")).toBeNull();
  });

  it("can sign out every other device", async () => {
    const [user] = await connection.db
      .select({ id: s.users.id })
      .from(s.users)
      .where(eq(s.users.email, "noa@example.com"));
    const here = await auth.createSession(connection.db, user!.id, meta);
    const phone = await auth.createSession(connection.db, user!.id, meta);
    const laptop = await auth.createSession(connection.db, user!.id, meta);
    const current = await auth.sessionCustomer(connection.db, here);
    expect(
      await auth.endSessions(connection.db, user!.id, current!.sessionId),
    ).toBe(2);
    expect(await auth.sessionCustomer(connection.db, phone)).toBeNull();
    expect(await auth.sessionCustomer(connection.db, laptop)).toBeNull();
    expect(await auth.sessionCustomer(connection.db, here)).not.toBeNull();
    expect(await auth.countSessions(connection.db, user!.id)).toBe(1);
  });

  it("stop working for a suspended account", async () => {
    const [user] = await connection.db
      .select({ id: s.users.id })
      .from(s.users)
      .where(eq(s.users.email, "closed@example.com"));
    const token = await auth.createSession(connection.db, user!.id, meta);
    expect(await auth.sessionCustomer(connection.db, token)).toBeNull();
  });
});

describe("attempt limits", () => {
  it("count within a window and can be cleared", async () => {
    const key = "test:signin:abc";
    for (let i = 0; i < 3; i++)
      expect((await countAttempt(connection.db, key, 3, 900)).allowed).toBe(
        true,
      );
    const fourth = await countAttempt(connection.db, key, 3, 900);
    expect(fourth.allowed).toBe(false);
    expect(fourth.retryAfterSeconds).toBeGreaterThan(800);
    expect((await isOverLimit(connection.db, key, 3)).allowed).toBe(false);
    await clearLimit(connection.db, key);
    expect((await isOverLimit(connection.db, key, 3)).allowed).toBe(true);
  });

  it("start again once the window has passed", async () => {
    const key = "test:window";
    await countAttempt(connection.db, key, 1, 900);
    await connection.db
      .update(s.rateLimits)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(s.rateLimits.key, key));
    expect((await countAttempt(connection.db, key, 1, 900)).allowed).toBe(true);
  });
});
