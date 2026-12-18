import { describe, expect, it } from "vitest";
import { connectPglite } from "@/db/connect";
import { databaseAnswers } from "@/lib/monitoring/health";

describe("health check", () => {
  it("says yes when the database answers", async () => {
    const connection = connectPglite();
    try {
      expect(await databaseAnswers(connection.db)).toBe(true);
    } finally {
      await connection.close();
    }
  });

  it("says no, without throwing, when the database is closed", async () => {
    const connection = connectPglite();
    await connection.close();
    expect(await databaseAnswers(connection.db)).toBe(false);
  });

  it("says no when the settings are wrong (no database at all)", async () => {
    const broken = Promise.reject(new Error("Server settings are invalid"));
    expect(await databaseAnswers(broken)).toBe(false);
  });

  it("says no when the database takes too long", async () => {
    const hanging = new Promise<never>(() => undefined);
    const started = Date.now();
    expect(await databaseAnswers(hanging, 50)).toBe(false);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
