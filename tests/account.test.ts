import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectPglite, type Connection } from "@/db/connect";
import * as s from "@/db/schema";
import { seedReferenceData } from "@/db/seed/reference";
import { getDictionary } from "@/i18n/dictionaries";
import * as book from "@/lib/account/addresses";
import { safeReturnPath } from "@/lib/auth/return-path";
import { isEmail, normalizePhone } from "@/lib/forms";

let connection: Connection;
let db: Connection["db"];
const dict = getDictionary("en");

beforeAll(async () => {
  connection = connectPglite();
  await connection.migrate();
  await seedReferenceData(connection.db);
  db = connection.db;
});

afterAll(async () => {
  await connection.close();
});

describe("where sign-in returns to", () => {
  it("accepts only pages of this store in the same language", () => {
    expect(safeReturnPath("en", "/en/checkout")).toBe("/en/checkout");
    expect(safeReturnPath("he", "/he")).toBe("/he");
    expect(safeReturnPath("en", "/en/bag?x=1")).toBe("/en/bag?x=1");
  });

  it("refuses other sites and tricks", () => {
    for (const value of [
      "https://evil.example/en",
      "//evil.example",
      "/en//evil.example",
      "/en/\\evil.example",
      "/en/%2F%2Fevil.example",
      "/en/x@evil.example",
      "/ar/checkout",
      "/english",
      `/en/${"a".repeat(400)}`,
      undefined,
      42,
    ]) {
      expect(safeReturnPath("en", value)).toBe("/en/account");
    }
  });
});

describe("form values", () => {
  it("recognises email addresses", () => {
    expect(isEmail("dana@example.com")).toBe(true);
    expect(isEmail("dana@example")).toBe(false);
    expect(isEmail("dana example@x.com")).toBe(false);
    expect(isEmail(`${"a".repeat(250)}@x.com`)).toBe(false);
  });

  it("stores phones in the international form", () => {
    expect(normalizePhone("+972 50-123-4567")).toBe("+972501234567");
    expect(normalizePhone("⁨+44 (20) 7946 0958⁩")).toBe("+442079460958");
    expect(normalizePhone("050 1234567")).toBeNull();
    expect(normalizePhone("+0 123")).toBeNull();
  });
});

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

const rules: book.CountryRule[] = [
  { code: "IL", postalCodeRequired: true },
  { code: "IE", postalCodeRequired: false },
];

describe("reading an address", () => {
  it("names each missing field", () => {
    const result = book.readAddress(form({}), dict, rules);
    expect(result.address).toBeNull();
    expect(Object.keys(result.fields).sort()).toEqual([
      "city",
      "countryCode",
      "fullName",
      "line1",
    ]);
  });

  it("asks for a postal code only where the country uses one", () => {
    const base = { fullName: "Dana Levi", line1: "Herzl 1", city: "Haifa" };
    expect(
      book.readAddress(form({ ...base, countryCode: "IL" }), dict, rules).fields
        .postalCode,
    ).toBe(dict.address.postalRequired);
    expect(
      book.readAddress(form({ ...base, countryCode: "IE" }), dict, rules)
        .address,
    ).toMatchObject({ countryCode: "IE" });
  });

  it("refuses countries outside the list given and badly formed values", () => {
    const base = {
      fullName: "Dana Levi",
      line1: "Herzl 1",
      city: "Haifa",
      postalCode: "3100000",
    };
    expect(
      book.readAddress(form({ ...base, countryCode: "US" }), dict, rules).fields
        .countryCode,
    ).toBeDefined();
    expect(
      book.readAddress(
        form({ ...base, countryCode: "IL", phone: "050" }),
        dict,
        rules,
      ).fields.phone,
    ).toBe(dict.account.phoneInvalid);
    expect(
      book.readAddress(
        form({ ...base, countryCode: "IL", city: "x".repeat(81) }),
        dict,
        rules,
      ).fields.city,
    ).toBe("Use 80 characters or fewer.");
    expect(
      book.readAddress(
        form({ ...base, countryCode: "IL", postalCode: "<b>" }),
        dict,
        rules,
      ).fields.postalCode,
    ).toBeDefined();
  });

  it("returns a clean address", () => {
    const result = book.readAddress(
      form({
        fullName: " Dana Levi ",
        line1: "Herzl 1",
        line2: "",
        city: "Haifa",
        postalCode: "ab1 2cd",
        countryCode: "IL",
        phone: "+972 4 123 4567",
      }),
      dict,
      rules,
    );
    expect(result.address).toEqual({
      fullName: "Dana Levi",
      company: undefined,
      line1: "Herzl 1",
      line2: undefined,
      city: "Haifa",
      region: undefined,
      postalCode: "AB1 2CD",
      countryCode: "IL",
      phone: "+97241234567",
    });
  });
});

describe("the address book", () => {
  const address = {
    fullName: "Dana Levi",
    line1: "Herzl 1",
    city: "Haifa",
    postalCode: "3100000",
    countryCode: "IL",
  };

  async function customer(email: string) {
    const [row] = await db
      .insert(s.users)
      .values({ email })
      .returning({ id: s.users.id });
    return row!.id;
  }

  it("makes the first address the default and moves the default on request", async () => {
    const userId = await customer("book-one@example.com");
    const first = await book.saveAddress(db, userId, address, {
      makeDefault: false,
    });
    const second = await book.saveAddress(
      db,
      userId,
      { ...address, line1: "Herzl 2" },
      { makeDefault: false },
    );
    expect(first.kind).toBe("saved");
    let list = await book.listAddresses(db, userId);
    expect(list.find((a) => a.isDefault)?.line1).toBe("Herzl 1");
    if (second.kind !== "saved") throw new Error("not saved");
    await book.setDefault(db, userId, second.id);
    list = await book.listAddresses(db, userId);
    expect(list.filter((a) => a.isDefault).map((a) => a.line1)).toEqual([
      "Herzl 2",
    ]);
  });

  it("passes the default on when the default address is deleted", async () => {
    const userId = await customer("book-two@example.com");
    const first = await book.saveAddress(db, userId, address, {
      makeDefault: false,
    });
    await book.saveAddress(
      db,
      userId,
      { ...address, line1: "Herzl 2" },
      { makeDefault: false },
    );
    if (first.kind !== "saved") throw new Error("not saved");
    await book.deleteAddress(db, userId, first.id);
    const list = await book.listAddresses(db, userId);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ line1: "Herzl 2", isDefault: true });
  });

  it("keeps at most ten addresses", async () => {
    const userId = await customer("book-three@example.com");
    for (let i = 0; i < book.MAX_ADDRESSES; i++) {
      expect(
        (
          await book.saveAddress(
            db,
            userId,
            { ...address, line1: `Street ${i}` },
            { makeDefault: false },
          )
        ).kind,
      ).toBe("saved");
    }
    expect(
      (await book.saveAddress(db, userId, address, { makeDefault: false }))
        .kind,
    ).toBe("limit");
  });

  it("never changes or deletes another customer's address", async () => {
    const owner = await customer("book-owner@example.com");
    const other = await customer("book-other@example.com");
    const saved = await book.saveAddress(db, owner, address, {
      makeDefault: false,
    });
    if (saved.kind !== "saved") throw new Error("not saved");
    expect(
      (
        await book.saveAddress(
          db,
          other,
          { ...address, city: "Eilat" },
          { id: saved.id, makeDefault: true },
        )
      ).kind,
    ).toBe("missing");
    await book.deleteAddress(db, other, saved.id);
    await book.setDefault(db, other, saved.id);
    const list = await book.listAddresses(db, owner);
    expect(list).toHaveLength(1);
    expect(list[0]?.city).toBe("Haifa");
    expect(await book.listAddresses(db, other)).toEqual([]);
  });
});

describe("account email on a deployed site", () => {
  it("is not sent, and nothing reaches the outbox, until an email provider is set up", async () => {
    vi.resetModules();
    vi.stubEnv("APP_ENV", "staging");
    vi.stubEnv("DATABASE_URL", "postgres://shop@db.example/luxera");
    vi.stubEnv("APP_URL", "https://shop.example");
    vi.stubEnv("AUTH_SECRET", "a-test-secret-that-is-long-enough-1234");
    try {
      const deployed = await import("@/lib/mail");
      expect(deployed.mailIsAvailable()).toBe(false);
      const before = await db.$count(s.notifications);
      const result = await deployed.sendAccountMail(db, {
        to: "someone@example.com",
        userId: null,
        locale: "en",
        template: "resetPassword",
        brand: "LUXÉRA",
        url: "https://shop.example/en/account/reset?token=x",
      });
      expect(result).toBe("unavailable");
      expect(await db.$count(s.notifications)).toBe(before);
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});
