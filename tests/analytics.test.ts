import { describe, expect, it } from "vitest";
import {
  analyticsConfig,
  analyticsHosts,
  asksForConsent,
} from "@/lib/analytics/config";
import { readConsent, writeConsent } from "@/lib/analytics/consent";
import { paidRecently } from "@/lib/orders/access";
import { buildCsp } from "@/lib/security/csp";

describe("measuring tools", () => {
  it("are switched on only by well-formed IDs", () => {
    const on = analyticsConfig({
      APP_ENV: "production",
      GA4_MEASUREMENT_ID: " g-abc123xyz ",
      META_PIXEL_ID: "123456789012345",
    });
    expect(on).toEqual({
      ga4: "G-ABC123XYZ",
      metaPixel: "123456789012345",
      mode: "live",
    });
    const bad = analyticsConfig({
      APP_ENV: "production",
      GA4_MEASUREMENT_ID: "UA-1234-1",
      META_PIXEL_ID: "pixel",
    });
    expect(bad.ga4).toBeNull();
    expect(bad.metaPixel).toBeNull();
    expect(asksForConsent(bad)).toBe(false);
  });

  it("never reach Google or Meta from a local or test copy", () => {
    const local = analyticsConfig({
      APP_ENV: "local",
      GA4_MEASUREMENT_ID: "G-ABC123XYZ",
    });
    expect(local.mode).toBe("local");
    expect(analyticsHosts(local)).toEqual({ script: [], connect: [], img: [] });
    expect(asksForConsent(local)).toBe(true);
  });

  it("open the security policy only for the tools that are on", () => {
    const ga = analyticsHosts(
      analyticsConfig({
        APP_ENV: "production",
        GA4_MEASUREMENT_ID: "G-ABCDEF",
      }),
    );
    const csp = buildCsp({ nonce: "n", isDev: false, analytics: ga });
    expect(csp).toContain(
      "script-src 'self' 'nonce-n' 'strict-dynamic' https://www.googletagmanager.com",
    );
    expect(csp).toContain("https://*.google-analytics.com");
    expect(csp).not.toContain("facebook");
    const none = buildCsp({ nonce: "n", isDev: false });
    expect(none).toContain("connect-src 'self';");
  });
});

describe("the cookie answer", () => {
  it("is read back exactly, and nonsense counts as no answer", () => {
    const answer = { analytics: true, marketing: false, at: 1_766_000_000_000 };
    expect(readConsent(writeConsent(answer))).toEqual(answer);
    expect(readConsent("1.1.1")).toBeNull();
    expect(readConsent("yes")).toBeNull();
    expect(readConsent(undefined)).toBeNull();
  });
});

describe("purchase reports", () => {
  it("go only while the payment is fresh", () => {
    const now = new Date("2026-12-17T12:00:00Z");
    expect(paidRecently(null, now)).toBe(false);
    expect(paidRecently(new Date("2026-12-17T08:00:00Z"), now)).toBe(true);
    expect(paidRecently(new Date("2026-12-10T08:00:00Z"), now)).toBe(false);
  });
});
