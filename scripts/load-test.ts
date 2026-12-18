/*
 * A load test: many visitors at once reading the shop's pages, for a set time. Built only on Node
 * itself (no extra package). It reads pages and never posts forms, so it creates no orders,
 * accounts or messages.
 *
 *   npm run load-test                                  local server on port 3040, 10 visitors, 20 s
 *   npm run load-test -- --base http://localhost:3041 --visitors 25 --seconds 30
 *   npm run load-test -- --base https://staging.example.com --confirm-host staging.example.com
 *
 * Only a local server is tested without asking: any other address must be named twice (--base
 * and --confirm-host), so the live shop is never loaded by mistake. Test a staging copy, not the
 * live shop: a WAF (Cloudflare) may rightly block a flood from one address.
 */

type Options = {
  base: URL;
  visitors: number;
  seconds: number;
  paths: string[];
};

const DEFAULT_PATHS = [
  "/en",
  "/he",
  "/ar/shop",
  "/en/shop/jewelry",
  "/he/product/pearl-drop-earrings",
  "/en/search?q=ring",
  "/en/bag",
];

function readOptions(argv: string[]): Options {
  const value = (name: string) => {
    const at = argv.indexOf(`--${name}`);
    return at === -1 ? undefined : argv[at + 1];
  };
  const base = new URL(value("base") ?? "http://localhost:3040");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
  if (!local && value("confirm-host") !== base.hostname)
    throw new Error(
      `${base.hostname} is not this computer. To load it, add --confirm-host ${base.hostname} (a staging copy, never the live shop).`,
    );
  const visitors = Number(value("visitors") ?? 10);
  const seconds = Number(value("seconds") ?? 20);
  if (!Number.isInteger(visitors) || visitors < 1 || visitors > 200)
    throw new Error("--visitors must be a whole number from 1 to 200.");
  if (!Number.isFinite(seconds) || seconds < 1 || seconds > 600)
    throw new Error("--seconds must be from 1 to 600.");
  const paths = value("paths")?.split(",").filter(Boolean) ?? DEFAULT_PATHS;
  return { base, visitors, seconds, paths };
}

type Result = { path: string; ms: number; status: number | "failed" };

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(
    sorted.length - 1,
    Math.ceil((p / 100) * sorted.length) - 1,
  );
  return sorted[Math.max(0, index)]!;
}

function summarise(label: string, rows: Result[]) {
  const times = rows.map((row) => row.ms).sort((a, b) => a - b);
  const failed = rows.filter(
    (row) => row.status === "failed" || row.status >= 500,
  ).length;
  return {
    address: label,
    requests: rows.length,
    "failed or 5xx": failed,
    "median ms": Math.round(percentile(times, 50)),
    "p90 ms": Math.round(percentile(times, 90)),
    "p99 ms": Math.round(percentile(times, 99)),
    "slowest ms": Math.round(times.at(-1) ?? 0),
  };
}

async function main() {
  const options = readOptions(process.argv.slice(2));
  const results: Result[] = [];
  const statuses = new Map<string, number>();
  const end = Date.now() + options.seconds * 1000;
  let next = 0;

  // Warm up once, so the first-compile time of a page doesn't count.
  for (const path of options.paths)
    await fetch(new URL(path, options.base))
      .then((response) => response.arrayBuffer())
      .catch(() => undefined);

  console.log(
    `Loading ${options.base.origin} with ${options.visitors} visitors for ${options.seconds} s…`,
  );
  const visitor = async () => {
    while (Date.now() < end) {
      const path = options.paths[next++ % options.paths.length]!;
      const started = performance.now();
      let status: Result["status"];
      try {
        const response = await fetch(new URL(path, options.base), {
          redirect: "manual",
          signal: AbortSignal.timeout(30_000),
        });
        await response.arrayBuffer();
        status = response.status;
      } catch {
        status = "failed";
      }
      const ms = performance.now() - started;
      results.push({ path, ms, status });
      statuses.set(String(status), (statuses.get(String(status)) ?? 0) + 1);
    }
  };
  const started = performance.now();
  await Promise.all(Array.from({ length: options.visitors }, visitor));
  const elapsed = (performance.now() - started) / 1000;

  console.table([
    ...options.paths.map((path) =>
      summarise(
        path,
        results.filter((row) => row.path === path),
      ),
    ),
    summarise("all pages", results),
  ]);
  console.log(
    `${results.length} pages in ${elapsed.toFixed(1)} s = ${(results.length / elapsed).toFixed(1)} pages a second.`,
  );
  console.log(
    "Answers:",
    [...statuses].map(([code, n]) => `${code} × ${n}`).join(", "),
  );
  const bad = results.filter(
    (row) => row.status === "failed" || row.status >= 500,
  ).length;
  if (bad > 0) {
    console.error(`${bad} requests failed or got a server error.`);
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
