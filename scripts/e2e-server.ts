/*
 * Starts a throwaway copy of the built shop for the browser tests (npm run test:e2e starts it for
 * Playwright; run `npm run build` first). It never touches the developer's data or a real service:
 * - its own local database in .data/e2e, emptied on every start, with the demo catalogue and the
 *   store's demo delivery rates;
 * - every setting named in .env.example is blanked (no database address, provider keys, email,
 *   bot check or analytics), whatever this computer or a .env.local file holds, and APP_ENV is
 *   "test", so payments and carriers could only ever run in their test modes;
 * - one staff invitation, written to .data/e2e/state.json for the staff test.
 */
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import {
  E2E_DATA_DIR,
  E2E_PORT,
  E2E_STATE_FILE,
  E2E_URL,
  type E2eState,
} from "../e2e/support/server";

const root = process.cwd();
const tsx = path.join(root, "node_modules", "tsx", "dist", "cli.mjs");
const next = path.join(root, "node_modules", "next", "dist", "bin", "next");

function settings(): NodeJS.ProcessEnv {
  // NODE_ENV is left for each program to set: the seed scripts refuse to run as "production".
  const result: Record<string, string | undefined> = { ...process.env };
  delete result.NODE_ENV;
  // An empty value is kept: neither Next nor the scripts fill it from a .env file afterwards.
  const template = readFileSync(path.join(root, ".env.example"), "utf8");
  for (const [, name] of template.matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm))
    result[name!] = "";
  return {
    ...result,
    APP_ENV: "test",
    APP_URL: E2E_URL,
    AUTH_SECRET: randomBytes(32).toString("base64url"),
    BRAND_GUIDE_PUBLIC: "false",
    DATABASE_POOL_MAX: "5",
    PASSWORD_BREACH_CHECK: "off",
    PAYMENTS_MODE: "test",
    SHIPPING_MODE: "test",
    LOCAL_DATABASE_DIR: path.join(E2E_DATA_DIR, "pglite"),
  } as unknown as NodeJS.ProcessEnv;
}

function run(args: string[], env: NodeJS.ProcessEnv): string {
  const result = spawnSync(process.execPath, [tsx, ...args], {
    cwd: root,
    env,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    process.stderr.write(result.stdout + result.stderr);
    throw new Error(`Preparing the test shop failed: ${args.join(" ")}`);
  }
  return result.stdout;
}

function main() {
  if (!existsSync(path.join(root, ".next", "BUILD_ID")))
    throw new Error("Build the shop first: npm run build");

  rmSync(E2E_DATA_DIR, { recursive: true, force: true });
  mkdirSync(E2E_DATA_DIR, { recursive: true });
  const env = settings();

  process.stdout.write(run(["scripts/seed-demo.ts"], env));
  const staff = { email: "owner@e2e.test", name: "Test Owner" };
  const added = run(
    [
      "--conditions=react-server",
      "scripts/staff.ts",
      "add",
      staff.email,
      "--name",
      staff.name,
      "--role",
      "owner",
    ],
    env,
  );
  const inviteUrl = added.match(/https?:\/\/\S+/)?.[0];
  if (!inviteUrl?.startsWith(`${E2E_URL}/`))
    throw new Error("The staff script gave no invitation link.");
  const state: E2eState = { staff: { ...staff, inviteUrl } };
  writeFileSync(E2E_STATE_FILE, JSON.stringify(state, null, 2));

  const server = spawn(
    process.execPath,
    [next, "start", "--port", String(E2E_PORT)],
    {
      cwd: root,
      env,
      stdio: "inherit",
    },
  );
  const stop = () => server.kill();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  server.on("exit", (code) => process.exit(code ?? 0));
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
