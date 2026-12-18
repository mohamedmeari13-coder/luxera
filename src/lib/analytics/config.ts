/*
 * Which measuring tools are switched on, read from the server settings (they are public IDs,
 * not secrets: they end up in the page). No ID, no tool, and no cookie banner for it.
 *
 * On a developer machine or in tests (APP_ENV local/test) nothing is sent to Google or Meta:
 * events are written to the browser console instead, so the consent flow and the events can be
 * checked without a real account. A staging site should use its own test property, never the
 * live shop's IDs.
 */

export type AnalyticsConfig = {
  ga4: string | null;
  metaPixel: string | null;
  /** "local": console only. "live": the real tools load (after consent). */
  mode: "local" | "live";
};

export function analyticsConfig(
  source: Record<string, string | undefined> = process.env,
): AnalyticsConfig {
  const ga4 = source.GA4_MEASUREMENT_ID?.trim().toUpperCase() ?? "";
  const pixel = source.META_PIXEL_ID?.trim() ?? "";
  const appEnv = source.APP_ENV ?? "local";
  return {
    ga4: /^G-[A-Z0-9]{4,20}$/.test(ga4) ? ga4 : null,
    metaPixel: /^\d{8,20}$/.test(pixel) ? pixel : null,
    mode: appEnv === "local" || appEnv === "test" ? "local" : "live",
  };
}

/** Whether visitors are asked at all: something is switched on, or this is a local preview. */
export function asksForConsent(config: AnalyticsConfig): boolean {
  return config.mode === "local" || Boolean(config.ga4 || config.metaPixel);
}

/**
 * Hosts the security policy must allow for the tools that are on (live mode only). Google's own
 * guide lists its collection hosts with wildcards (they vary by region); these are for sending
 * measurements and small images only, never for scripts.
 */
export function analyticsHosts(config: AnalyticsConfig) {
  const script: string[] = [];
  const connect: string[] = [];
  const img: string[] = [];
  if (config.mode !== "live") return { script, connect, img };
  if (config.ga4) {
    script.push("https://www.googletagmanager.com");
    connect.push(
      "https://*.google-analytics.com",
      "https://*.analytics.google.com",
      "https://www.googletagmanager.com",
    );
    img.push(
      "https://*.google-analytics.com",
      "https://www.googletagmanager.com",
    );
  }
  if (config.metaPixel) {
    script.push("https://connect.facebook.net");
    connect.push("https://www.facebook.com", "https://connect.facebook.net");
    img.push("https://www.facebook.com");
  }
  return { script, connect, img };
}
