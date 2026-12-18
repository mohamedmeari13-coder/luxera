import path from "node:path";

/** Where the browser tests' own copy of the shop runs (scripts/e2e-server.ts starts it). */
export const E2E_PORT = 3045;
export const E2E_URL = `http://localhost:${E2E_PORT}`;

/** Its own local database and notes, emptied on every start. Never the developer's .data/pglite. */
export const E2E_DATA_DIR = path.join(process.cwd(), ".data", "e2e");
export const E2E_STATE_FILE = path.join(E2E_DATA_DIR, "state.json");

/** What the start-up script prepared for the tests. */
export type E2eState = {
  staff: { email: string; name: string; inviteUrl: string };
};
