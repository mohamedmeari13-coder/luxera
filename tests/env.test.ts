import { describe, expect, it } from "vitest";
import { parseEnv } from "@/lib/env";

describe("server settings", () => {
  it("runs on a developer machine with nothing set", () => {
    const result = parseEnv({});
    expect(result.success).toBe(true);
    expect(result.data?.PAYMENTS_MODE).toBe("test");
    expect(result.data?.DATABASE_URL).toBeUndefined();
  });

  it("refuses a deployed site without a database or https", () => {
    const result = parseEnv({
      APP_ENV: "production",
      APP_URL: "http://shop.example",
    });
    expect(result.success).toBe(false);
    const paths = result.error!.issues.map((issue) => issue.path.join("."));
    expect(paths).toContain("DATABASE_URL");
    expect(paths).toContain("APP_URL");
    expect(paths).toContain("AUTH_SECRET");
  });

  it("refuses live payments anywhere but production", () => {
    const staging = parseEnv({
      APP_ENV: "staging",
      APP_URL: "https://staging.example",
      DATABASE_URL: "postgres://x",
      PAYMENTS_MODE: "live",
    });
    expect(staging.success).toBe(false);
    const production = parseEnv({
      APP_ENV: "production",
      APP_URL: "https://shop.example",
      DATABASE_URL: "postgres://x",
      AUTH_SECRET: "x".repeat(32),
      PAYMENTS_MODE: "live",
    });
    expect(production.success).toBe(true);
  });

  it("refuses a short AUTH_SECRET", () => {
    const result = parseEnv({ AUTH_SECRET: "short" });
    expect(result.success).toBe(false);
  });

  it("drops a trailing slash from the address", () => {
    expect(parseEnv({ APP_URL: "https://shop.example/" }).data?.APP_URL).toBe(
      "https://shop.example",
    );
  });
});
