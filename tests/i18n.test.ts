import { describe, expect, it } from "vitest";
import { locales } from "@/i18n/config";
import { fill, getDictionary } from "@/i18n/dictionaries";

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out.set(path, value);
    else for (const [k, v] of flatten(value, path)) out.set(k, v);
  }
  return out;
}

const placeholders = (text: string) =>
  [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("dictionaries", () => {
  const english = flatten(getDictionary("en") as unknown as Tree);

  for (const locale of locales) {
    const dictionary = flatten(getDictionary(locale) as unknown as Tree);

    it(`${locale} has exactly the English keys`, () => {
      expect([...dictionary.keys()].sort()).toEqual([...english.keys()].sort());
    });

    it(`${locale} has no empty text and keeps every placeholder`, () => {
      for (const [key, text] of dictionary) {
        expect(text.trim(), key).not.toBe("");
        expect(placeholders(text), key).toEqual(
          placeholders(english.get(key)!),
        );
      }
    });
  }

  it("Arabic and Hebrew are not copies of English", () => {
    const en = flatten(getDictionary("en") as unknown as Tree);
    for (const locale of ["ar", "he"] as const) {
      const other = flatten(getDictionary(locale) as unknown as Tree);
      const same = [...other].filter(
        ([key, text]) => text === en.get(key) && !/^[{}\w\s©.]*$/.test(text),
      );
      expect(same, locale).toEqual([]);
    }
  });
});

describe("fill", () => {
  it("replaces placeholders", () => {
    expect(fill("Only {count} left", { count: 2 })).toBe("Only 2 left");
  });
  it("throws on a missing value instead of showing {count}", () => {
    expect(() => fill("Only {count} left", {})).toThrow(/count/);
  });
});
