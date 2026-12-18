import { describe, expect, it } from "vitest";
import {
  localizePath,
  negotiateLocale,
  parseAcceptLanguage,
  splitLocale,
  switchLocalePath,
} from "@/i18n/negotiate";

describe("parseAcceptLanguage", () => {
  it("orders by quality and drops q=0 and *", () => {
    expect(parseAcceptLanguage("en;q=0.5, he-IL, ar;q=0.8, fr;q=0, *")).toEqual(
      ["he-IL", "ar", "en"],
    );
  });
  it("handles empty and malformed headers", () => {
    expect(parseAcceptLanguage(null)).toEqual([]);
    expect(parseAcceptLanguage(" , ;q=1")).toEqual([]);
    expect(parseAcceptLanguage("de;q=abc")).toEqual([]);
  });
});

describe("negotiateLocale", () => {
  it("prefers the remembered choice", () => {
    expect(negotiateLocale("ar", "he-IL,he")).toBe("ar");
  });
  it("ignores a forged cookie value", () => {
    expect(negotiateLocale("xx", "he-IL")).toBe("he");
  });
  it("matches region tags and the old Hebrew code", () => {
    expect(negotiateLocale(undefined, "ar-JO,ar;q=0.9")).toBe("ar");
    expect(negotiateLocale(undefined, "iw")).toBe("he");
  });
  it("skips unsupported languages and falls back to English", () => {
    expect(negotiateLocale(undefined, "fr-FR,de;q=0.8,he;q=0.5")).toBe("he");
    expect(negotiateLocale(undefined, "fr-FR")).toBe("en");
    expect(negotiateLocale(undefined, null)).toBe("en");
  });
});

describe("paths", () => {
  it("splits the language off an address", () => {
    expect(splitLocale("/he/c/rings")).toEqual({
      locale: "he",
      rest: "/c/rings",
    });
    expect(splitLocale("/he")).toEqual({ locale: "he", rest: "/" });
    expect(splitLocale("/he/")).toEqual({ locale: "he", rest: "/" });
    expect(splitLocale("/c/rings")).toEqual({ locale: null, rest: "/c/rings" });
    expect(splitLocale("/hebrew")).toEqual({ locale: null, rest: "/hebrew" });
  });
  it("builds and switches addresses", () => {
    expect(localizePath("ar", "/")).toBe("/ar");
    expect(localizePath("ar", "/c/rings")).toBe("/ar/c/rings");
    expect(switchLocalePath("/en/c/rings", "he")).toBe("/he/c/rings");
    expect(switchLocalePath("/en", "ar")).toBe("/ar");
  });
});
