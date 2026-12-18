import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { test as base, expect } from "@playwright/test";
import { getDictionary } from "../../src/i18n/dictionaries";
import { E2E_STATE_FILE, type E2eState } from "./server";

/*
 * Every browser test fails if the page throws or logs an error: a script blocked by the security
 * policy, a broken hydration or a failed request all show up here.
 */
export const test = base.extend<{ browserProblems: string[] }>({
  browserProblems: [
    async ({ page }, provide) => {
      const problems: string[] = [];
      page.on("pageerror", (error) =>
        problems.push(`Page error: ${error.message}`),
      );
      page.on("console", (message) => {
        if (message.type() === "error")
          problems.push(`Console error: ${message.text()}`);
      });
      await provide(problems);
      expect(problems, "errors in the browser").toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

/** The shop's own wording, so a copy change doesn't break the tests. */
export const en = getDictionary("en");
export const he = getDictionary("he");
export { fill } from "../../src/i18n/fill";

/** What scripts/e2e-server.ts prepared: the staff invitation. */
export function e2eState(): E2eState {
  return JSON.parse(readFileSync(E2E_STATE_FILE, "utf8")) as E2eState;
}

/** A fresh password for a throwaway test account; never a real one. */
export function testPassword(): string {
  return `e2e ${randomBytes(12).toString("base64url")}`;
}

/** A unique address on the reserved .test domain, which no mail server answers. */
export function testEmail(name: string): string {
  return `${name}-${randomBytes(4).toString("hex")}@e2e.test`;
}
