import { existsSync } from "node:fs";

/** Scripts read the same settings files the app does: .env.local first, then .env. */
for (const file of [".env.local", ".env"]) {
  if (existsSync(file)) process.loadEnvFile(file);
}
