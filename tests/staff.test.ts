import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectPglite, type Connection } from "@/db/connect";
import * as s from "@/db/schema";
import { seedReferenceData } from "@/db/seed/reference";
import { register } from "@/lib/auth/core";
import { decryptSecret, encryptSecret } from "@/lib/staff/secrets";
import {
  acceptInvite,
  completeSecondStep,
  createBackupCodes,
  deleteRole,
  inviteDetails,
  inviteStaff,
  listRoles,
  resetSecondStep,
  saveRole,
  secondStepState,
  setStaffActive,
  setStaffRoles,
  staffSession,
  startStaffSignIn,
  StaffRefused,
} from "@/lib/staff/core";
import {
  base32Decode,
  base32Encode,
  normalizeBackupCode,
  stepAt,
  totpCode,
  verifyTotp,
} from "@/lib/staff/totp";

let connection: Connection;
let db: Connection["db"];
const meta = { ip: "203.0.113.7", userAgent: "test" };
const password = "correct horse battery staple";

beforeAll(async () => {
  connection = connectPglite();
  await connection.migrate();
  await seedReferenceData(connection.db);
  db = connection.db;
});

afterAll(async () => {
  await connection.close();
});

async function roleId(code: string) {
  const [row] = await db
    .select({ id: s.roles.id })
    .from(s.roles)
    .where(eq(s.roles.code, code));
  return row!.id;
}

/** Invites, accepts and signs in with an authenticator: returns the session token and the secret. */
async function onboard(
  email: string,
  role = "owner",
  actor: string | null = null,
) {
  const { userId, token } = await inviteStaff(db, {
    email,
    displayName: email.split("@")[0]!,
    roleIds: [await roleId(role)],
    actorUserId: actor,
  });
  expect(await acceptInvite(db, token, password)).toMatchObject({ kind: "ok" });
  const first = await startStaffSignIn(db, email, password, meta);
  if (first.kind !== "second_step") throw new Error(first.kind);
  const state = await secondStepState(db, first.token, "LUXÉRA");
  if (!state || state.enrolled) throw new Error("expected enrolment");
  const now = Date.now();
  const done = await completeSecondStep(
    db,
    first.token,
    totpCode(state.secret, stepAt(now)),
    meta,
    now,
  );
  if (done.kind !== "ok") throw new Error(done.kind);
  const backupCodes = await createBackupCodes(db, userId, null);
  if (!backupCodes) throw new Error("no backup codes");
  return { userId, token: done.token, secret: state.secret, backupCodes };
}

describe("authenticator codes", () => {
  it("match the RFC 6238 test values", () => {
    const secret = base32Encode(Buffer.from("12345678901234567890"));
    expect(secret).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(base32Decode(secret)!.toString()).toBe("12345678901234567890");
    expect(totpCode(secret, stepAt(59_000))).toBe("287082");
    expect(totpCode(secret, stepAt(1_111_111_109_000))).toBe("081804");
    expect(totpCode(secret, stepAt(2_000_000_000_000))).toBe("279037");
  });

  it("accept the step before and after, and never the same step twice", () => {
    const secret = base32Encode(Buffer.from("12345678901234567890"));
    const now = 1_111_111_109_000;
    const step = stepAt(now);
    expect(verifyTotp(secret, totpCode(secret, step - 1), now, null)).toBe(
      step - 1,
    );
    expect(verifyTotp(secret, totpCode(secret, step + 1), now, null)).toBe(
      step + 1,
    );
    expect(
      verifyTotp(secret, totpCode(secret, step - 2), now, null),
    ).toBeNull();
    expect(verifyTotp(secret, totpCode(secret, step), now, step)).toBeNull();
    expect(verifyTotp(secret, "12345", now, null)).toBeNull();
    expect(normalizeBackupCode(" K7Q2 9FWX ")).toBe("k7q2-9fwx");
  });

  it("keep secrets encrypted, and refuse a changed one", () => {
    const sealed = encryptSecret("totp", "JBSWY3DPEHPK3PXP");
    expect(sealed).not.toContain("JBSWY3DPEHPK3PXP");
    expect(decryptSecret("totp", sealed)).toBe("JBSWY3DPEHPK3PXP");
    expect(decryptSecret("other", sealed)).toBeNull();
    const parts = sealed.split(".");
    parts[3] = parts[3]!.slice(0, -2) + (parts[3]!.endsWith("A") ? "BB" : "AA");
    expect(decryptSecret("totp", parts.join("."))).toBeNull();
  });
});

describe("staff sign-in", () => {
  it("takes an invitation, a password and an authenticator code", async () => {
    const { userId, token } = await inviteStaff(db, {
      email: "Owner@Luxera.test",
      displayName: "Owner",
      roleIds: [await roleId("owner")],
      actorUserId: null,
    });
    expect(await inviteDetails(db, token)).toEqual({
      email: "owner@luxera.test",
      displayName: "Owner",
      needsPassword: true,
    });
    expect(await acceptInvite(db, token, "short")).toMatchObject({
      kind: "password",
    });
    expect(await acceptInvite(db, token, password)).toEqual({
      kind: "ok",
      email: "owner@luxera.test",
    });
    // The link works once.
    expect(await acceptInvite(db, token, password)).toEqual({
      kind: "invalid",
    });

    expect(
      await startStaffSignIn(db, "owner@luxera.test", "wrong password!", meta),
    ).toEqual({
      kind: "wrong",
    });
    const first = await startStaffSignIn(
      db,
      "owner@luxera.test",
      password,
      meta,
    );
    expect(first).toMatchObject({ kind: "second_step", enrolled: false });
    if (first.kind !== "second_step") return;
    // Before the code, the token opens nothing.
    expect(await staffSession(db, first.token)).toBeNull();
    const state = await secondStepState(db, first.token, "LUXÉRA");
    if (!state || state.enrolled) throw new Error("expected enrolment");
    expect(state.uri).toContain("otpauth://totp/");
    const now = Date.now();
    expect(
      await completeSecondStep(db, first.token, "000000", meta, now),
    ).toMatchObject({
      kind: "wrong",
      triesLeft: 4,
    });
    const done = await completeSecondStep(
      db,
      first.token,
      totpCode(state.secret, stepAt(now)),
      meta,
      now,
    );
    expect(done).toMatchObject({ kind: "ok", justEnrolled: true });
    if (done.kind !== "ok") return;
    const codes = await createBackupCodes(db, userId, null);
    expect(codes).toHaveLength(10);
    // Once made, new codes need a current authenticator code.
    expect(await createBackupCodes(db, userId, null)).toBeNull();
    expect(await createBackupCodes(db, userId, "000000")).toBeNull();
    const later = now + 30_000;
    const again = await createBackupCodes(
      db,
      userId,
      totpCode(state.secret, stepAt(later)),
      later,
    );
    expect(again).toHaveLength(10);
    expect(again).not.toEqual(codes);
    const session = await staffSession(db, done.token);
    expect(session?.member).toMatchObject({
      id: userId,
      email: "owner@luxera.test",
    });
    expect(session?.member.permissions.has("staff.manage")).toBe(true);
    // The token from before the second step was replaced.
    expect(await staffSession(db, first.token)).toBeNull();
    expect(await completeSecondStep(db, first.token, "123456", meta)).toEqual({
      kind: "expired",
    });
    const [stored] = await db
      .select()
      .from(s.twoFactors)
      .where(eq(s.twoFactors.userId, userId));
    expect(stored!.secret).not.toContain(state.secret);
    expect(stored!.backupCodes).not.toContain(again![0]!);
  });

  it("refuses a code already used, and takes each backup code once", async () => {
    const staff = await onboard("codes@luxera.test");
    const now = Date.now();
    const again = await startStaffSignIn(
      db,
      "codes@luxera.test",
      password,
      meta,
    );
    if (again.kind !== "second_step") throw new Error(again.kind);
    expect(again.enrolled).toBe(true);
    // The code that finished enrolment cannot sign in again.
    expect(
      await completeSecondStep(
        db,
        again.token,
        totpCode(staff.secret, stepAt(now)),
        meta,
        now,
      ),
    ).toMatchObject({ kind: "wrong" });
    expect(
      await completeSecondStep(
        db,
        again.token,
        staff.backupCodes[0]!.toUpperCase(),
        meta,
      ),
    ).toMatchObject({ kind: "ok" });
    const third = await startStaffSignIn(
      db,
      "codes@luxera.test",
      password,
      meta,
    );
    if (third.kind !== "second_step") throw new Error(third.kind);
    expect(
      await completeSecondStep(db, third.token, staff.backupCodes[0]!, meta),
    ).toMatchObject({ kind: "wrong" });
  });

  it("ends the waiting session after five wrong codes", async () => {
    await onboard("tries@luxera.test");
    const pending = await startStaffSignIn(
      db,
      "tries@luxera.test",
      password,
      meta,
    );
    if (pending.kind !== "second_step") throw new Error(pending.kind);
    for (let i = 0; i < 5; i++)
      expect(
        (await completeSecondStep(db, pending.token, "000000", meta)).kind,
      ).toBe("wrong");
    expect(await completeSecondStep(db, pending.token, "000000", meta)).toEqual(
      {
        kind: "expired",
      },
    );
  });

  it("treats a customer like a wrong password, and locks an email after six failures", async () => {
    await register(db, {
      email: "customer@example.com",
      password,
      firstName: "Dana",
      lastName: "Levi",
      locale: "en",
    });
    expect(
      await startStaffSignIn(db, "customer@example.com", password, meta),
    ).toEqual({
      kind: "wrong",
    });
    const [history] = await db
      .select()
      .from(s.adminLoginHistory)
      .where(eq(s.adminLoginHistory.email, "customer@example.com"));
    expect(history).toMatchObject({
      succeeded: false,
      failureReason: "not_staff",
    });

    await onboard("locked@luxera.test");
    for (let i = 0; i < 6; i++)
      await startStaffSignIn(
        db,
        "locked@luxera.test",
        "not the password",
        meta,
      );
    expect(
      await startStaffSignIn(db, "locked@luxera.test", password, meta),
    ).toMatchObject({
      kind: "locked",
    });
  });

  it("ends a session left unused for two hours", async () => {
    const staff = await onboard("idle@luxera.test");
    expect(await staffSession(db, staff.token)).not.toBeNull();
    await db
      .update(s.adminSessions)
      .set({ lastSeenAt: sql`now() - interval '3 hours'` })
      .where(eq(s.adminSessions.userId, staff.userId));
    expect(await staffSession(db, staff.token)).toBeNull();
  });
});

describe("staff and roles", () => {
  it("gives each role only its permissions", async () => {
    const support = await onboard("care@luxera.test", "support");
    const session = await staffSession(db, support.token);
    expect(session?.member.permissions.has("orders.view")).toBe(true);
    expect(session?.member.permissions.has("orders.refund")).toBe(false);
    expect(session?.member.permissions.has("staff.manage")).toBe(false);
  });

  it("always keeps someone who can manage staff", async () => {
    // Only owners so far manage staff; switch every owner but one off, then try the last.
    const owners = await db
      .select({ id: s.adminUsers.userId })
      .from(s.adminUsers)
      .innerJoin(
        s.adminUserRoles,
        eq(s.adminUserRoles.userId, s.adminUsers.userId),
      )
      .where(eq(s.adminUserRoles.roleId, await roleId("owner")));
    const [keep, ...rest] = owners.map((o) => o.id);
    for (const id of rest) await setStaffActive(db, id, false, keep!);
    await expect(setStaffActive(db, keep!, false, rest[0]!)).rejects.toThrow(
      /last person/,
    );
    await expect(setStaffActive(db, keep!, false, keep!)).rejects.toThrow(
      /your own/,
    );
    await expect(
      setStaffRoles(db, keep!, [await roleId("support")], keep!),
    ).rejects.toThrow(StaffRefused);
    // Roles were left as they were.
    const session = await db
      .select()
      .from(s.adminUserRoles)
      .where(eq(s.adminUserRoles.userId, keep!));
    expect(session.map((r) => r.roleId)).toEqual([await roleId("owner")]);
    for (const id of rest) await setStaffActive(db, id, true, keep!);
  });

  it("ends the sessions of someone switched off, and resets a lost authenticator", async () => {
    const owner = await onboard("boss@luxera.test");
    const staff = await onboard("leaver@luxera.test", "catalog");
    await setStaffActive(db, staff.userId, false, owner.userId);
    expect(await staffSession(db, staff.token)).toBeNull();
    expect(
      await startStaffSignIn(db, "leaver@luxera.test", password, meta),
    ).toEqual({
      kind: "wrong",
    });
    await setStaffActive(db, staff.userId, true, owner.userId);
    await resetSecondStep(db, staff.userId, owner.userId);
    const again = await startStaffSignIn(
      db,
      "leaver@luxera.test",
      password,
      meta,
    );
    expect(again).toMatchObject({ kind: "second_step", enrolled: false });
    const audit = await db
      .select({ action: s.auditLogs.action })
      .from(s.auditLogs)
      .where(eq(s.auditLogs.entityId, staff.userId));
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        "staff.deactivated",
        "staff.reactivated",
        "staff.authenticator_reset",
      ]),
    );
  });

  it("creates custom roles, keeps the Owner role whole, and keeps roles in use", async () => {
    const owner = await onboard("roles@luxera.test");
    const id = await saveRole(
      db,
      {
        name: "Photo studio",
        description: "Photos only",
        permissions: ["products.view", "products.edit", "made.up"],
      },
      owner.userId,
    );
    const role = (await listRoles(db)).find((r) => r.id === id)!;
    expect(role.code).toMatch(/^photo_studio_[a-z]{5}$/);
    expect(role.permissions.sort()).toEqual(["products.edit", "products.view"]);
    await expect(
      saveRole(
        db,
        {
          id: await roleId("owner"),
          name: "Owner",
          description: "",
          permissions: ["products.view"],
        },
        owner.userId,
      ),
    ).rejects.toThrow(/Owner role/);
    await inviteStaff(db, {
      email: "studio@luxera.test",
      displayName: "Studio",
      roleIds: [id],
      actorUserId: owner.userId,
    });
    await expect(deleteRole(db, id, owner.userId)).rejects.toThrow(
      /still have this role/,
    );
    await expect(
      deleteRole(db, await roleId("support"), owner.userId),
    ).rejects.toThrow(/Built-in/);
    await expect(
      inviteStaff(db, {
        email: "studio@luxera.test",
        displayName: "Studio",
        roleIds: [id],
        actorUserId: owner.userId,
      }),
    ).rejects.toThrow(/already on the staff/);
  });
});
