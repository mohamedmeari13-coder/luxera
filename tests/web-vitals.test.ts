import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/*
 * Page speed from real visitors (Core Web Vitals), run against the browser code with a stand-in
 * window in local mode, where nothing leaves the page: events are kept in window.__lxAnalytics.
 */

type Recorded = { name: string; params: Record<string, unknown>; to: string[] };
const page = {
  location: new URL("https://shop.test/en/shop"),
  addEventListener: () => undefined,
  __lxAnalytics: [] as Recorded[],
};

beforeAll(() => {
  vi.stubGlobal("window", page);
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});

afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const local = { ga4: null, metaPixel: null, mode: "local" as const };

describe("page speed from real visitors", () => {
  it("waits for an answer, and is dropped after a no to statistics", async () => {
    const { configure, trackVital } =
      await import("@/components/analytics/track");
    configure(local, null);
    trackVital({ name: "LCP", value: 1800, id: "v1", rating: "good" });
    expect(page.__lxAnalytics).toHaveLength(0);
    // A yes to advertising alone: the waiting measurement is dropped, never sent there.
    configure(local, { analytics: false, marketing: true, at: 1 });
    expect(page.__lxAnalytics).toHaveLength(0);
    trackVital({ name: "INP", value: 90, id: "v2" });
    expect(page.__lxAnalytics).toHaveLength(0);
  });

  it("is sent with statistics consent, rounded, and only the five measures", async () => {
    const { configure, trackVital } =
      await import("@/components/analytics/track");
    configure(local, { analytics: true, marketing: true, at: 1 });
    trackVital({ name: "LCP", value: 1834.56, id: "v3", rating: "good" });
    trackVital({ name: "CLS", value: 0.04321, id: "v4", rating: "good" });
    trackVital({ name: "FID", value: 12, id: "v5" });
    trackVital({ name: "Next.js-hydration", value: 40, id: "v6" });
    expect(page.__lxAnalytics).toEqual([
      {
        name: "web_vitals",
        params: {
          metric_name: "LCP",
          metric_value: 1835,
          metric_id: "v3",
          metric_rating: "good",
        },
        to: ["statistics"],
      },
      {
        name: "web_vitals",
        params: {
          metric_name: "CLS",
          metric_value: 0.043,
          metric_id: "v4",
          metric_rating: "good",
        },
        to: ["statistics"],
      },
    ]);
  });
});
