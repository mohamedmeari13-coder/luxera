/*
 * Shop events (page views, a piece viewed, added to the bag, checkout started, purchase) sent to
 * the measuring tools the visitor agreed to. Before an answer, events wait on the page; after a
 * "no", they are dropped. Nothing personal is sent: no name, email, phone or address, and never
 * an address that carries a private key (order and email links): events wait until the page has
 * cleaned its address, or are dropped with it.
 *
 * Page speed as visitors feel it (Core Web Vitals: loading, layout shifts, how fast a tap answers)
 * goes to the statistics tool only, with the same consent, never to the advertising one.
 *
 * In local mode nothing leaves the browser: events are written to the console (and kept in
 * window.__lxAnalytics) so the flow can be checked without real accounts.
 */

import type { Consent } from "@/lib/analytics/consent";

export const URL_CLEAN_EVENT = "lx:url-clean";
export const CONSENT_OPEN_EVENT = "lx:consent-open";

export type Item = {
  item_id: string;
  item_name: string;
  price: number;
  quantity: number;
};

export type EventName =
  | "page_view"
  | "view_item"
  | "add_to_cart"
  | "begin_checkout"
  | "purchase"
  | "web_vitals";

export type EventParams = {
  currency?: string;
  value?: number;
  items?: Item[];
  transaction_id?: string;
  shipping?: number;
  tax?: number;
  /** web_vitals only: LCP, CLS, INP, FCP or TTFB, its value, and good / needs-improvement / poor. */
  metric_name?: string;
  metric_value?: number;
  metric_id?: string;
  metric_rating?: string;
};

type Setup = {
  ga4: string | null;
  metaPixel: string | null;
  mode: "local" | "live";
};

type Gtag = (...args: unknown[]) => void;
type Fbq = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue?: unknown[];
  push?: unknown;
  loaded?: boolean;
  version?: string;
  disablePushState?: boolean;
};

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: Gtag;
    fbq?: Fbq;
    _fbq?: Fbq;
    __lxAnalytics?: Array<{ name: string; params: EventParams; to: string[] }>;
  }
}

const SENSITIVE = ["k", "t", "c", "s", "token", "code"];

/** True while the address holds a private key; nothing is loaded or sent then. */
export function addressIsPrivate(): boolean {
  const params = new URLSearchParams(window.location.search);
  return SENSITIVE.some((name) => params.has(name));
}

const cleanLocation = () =>
  `${window.location.origin}${window.location.pathname}`;

let setup: Setup | null = null;
let consent: Consent | null = null;
let loaded = { ga4: false, meta: false };
const waiting: Array<[EventName, EventParams]> = [];

const metaNames: Record<Exclude<EventName, "web_vitals">, string> = {
  page_view: "PageView",
  view_item: "ViewContent",
  add_to_cart: "AddToCart",
  begin_checkout: "InitiateCheckout",
  purchase: "Purchase",
};

function loadScript(src: string) {
  const script = document.createElement("script");
  script.async = true;
  script.src = src;
  document.head.appendChild(script);
}

function loadGa4(id: string, marketing: boolean) {
  if (loaded.ga4) return;
  loaded.ga4 = true;
  window.dataLayer = window.dataLayer ?? [];
  // gtag must push the arguments object itself, as Google's snippet does.
  window.gtag = function gtag() {
    // eslint-disable-next-line prefer-rest-params
    window.dataLayer!.push(arguments);
  };
  window.gtag("consent", "default", {
    analytics_storage: "granted",
    ad_storage: marketing ? "granted" : "denied",
    ad_user_data: marketing ? "granted" : "denied",
    ad_personalization: marketing ? "granted" : "denied",
  });
  window.gtag("js", new Date());
  window.gtag("config", id, {
    send_page_view: false,
    page_location: cleanLocation(),
    page_referrer: "",
  });
  loadScript(
    `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`,
  );
}

function loadMeta(id: string) {
  if (loaded.meta) return;
  loaded.meta = true;
  // Meta's standard loader, written out: calls wait in a queue until the script arrives.
  const fbq: Fbq = function (...args: unknown[]) {
    if (fbq.callMethod) fbq.callMethod(...args);
    else fbq.queue!.push(args);
  } as Fbq;
  fbq.push = fbq;
  fbq.loaded = true;
  fbq.version = "2.0";
  fbq.queue = [];
  // Page views are sent by the shop itself, with the address cleaned: not by the pixel on its own.
  fbq.disablePushState = true;
  window.fbq = fbq;
  window._fbq = fbq;
  loadScript("https://connect.facebook.net/en_US/fbevents.js");
  fbq("set", "autoConfig", false, id);
  fbq("init", id);
}

function send(name: EventName, params: EventParams) {
  if (!setup || !consent) return;
  // Page speed goes to statistics only: without that consent it is dropped, even if it waited.
  if (name === "web_vitals" && !consent.analytics) return;
  if (setup.mode === "local") {
    // Which kinds of measuring this event would reach, had the tools been real.
    const allowed = [
      ...(consent.analytics ? ["statistics"] : []),
      ...(consent.marketing && name !== "web_vitals" ? ["advertising"] : []),
    ];
    const record = { name, params, to: allowed };
    (window.__lxAnalytics = window.__lxAnalytics ?? []).push(record);
    console.info("[analytics, local only]", name, params);
    return;
  }
  if (consent.analytics && setup.ga4 && window.gtag)
    window.gtag("event", name, {
      ...params,
      page_location: cleanLocation(),
      page_title: document.title,
      send_to: setup.ga4,
    });
  if (
    name !== "web_vitals" &&
    consent.marketing &&
    setup.metaPixel &&
    window.fbq
  ) {
    const meta =
      name === "page_view"
        ? {}
        : {
            currency: params.currency,
            value: params.value,
            content_type: "product",
            content_ids: params.items?.map((item) => item.item_id),
            num_items: params.items?.reduce((n, item) => n + item.quantity, 0),
          };
    window.fbq("track", metaNames[name], meta);
  }
}

function flush() {
  if (!setup || !consent || addressIsPrivate()) return;
  if (setup.mode === "live") {
    if (consent.analytics && setup.ga4) loadGa4(setup.ga4, consent.marketing);
    if (consent.marketing && setup.metaPixel) loadMeta(setup.metaPixel);
  }
  while (waiting.length > 0) {
    const [name, params] = waiting.shift()!;
    send(name, params);
  }
}

/** Called by the banner whenever the answer is known or changes. */
export function configure(next: Setup, answer: Consent | null) {
  setup = next;
  consent = answer;
  if (answer && !answer.analytics && !answer.marketing) waiting.length = 0;
  flush();
}

export function track(name: EventName, params: EventParams = {}) {
  if (consent && !consent.analytics && !consent.marketing) return;
  // A view of a page with a private key in its address is not counted at all.
  if (name === "page_view" && addressIsPrivate()) return;
  waiting.push([name, params]);
  if (waiting.length > 30) waiting.shift();
  flush();
}

if (typeof window !== "undefined")
  window.addEventListener(URL_CLEAN_EVENT, () => flush());

const VITALS = new Set(["LCP", "CLS", "INP", "FCP", "TTFB"]);

/** One page-speed measurement, from Next.js's reporter (see Analytics). Statistics consent only. */
export function trackVital(metric: {
  name: string;
  value: number;
  id: string;
  rating?: string;
}) {
  if (!VITALS.has(metric.name)) return;
  if (consent && !consent.analytics) return;
  track("web_vitals", {
    metric_name: metric.name,
    // CLS is a small fraction: kept to three decimals; the times are whole milliseconds.
    metric_value:
      metric.name === "CLS"
        ? Math.round(metric.value * 1000) / 1000
        : Math.round(metric.value),
    metric_id: metric.id,
    metric_rating: metric.rating,
  });
}

/** After a "no" to tools already loaded: their cookies are removed (the page then reloads). */
export function forgetToolCookies() {
  for (const part of document.cookie.split(";")) {
    const name = part.split("=")[0]!.trim();
    if (/^(_ga|_gid|_gat|_fbp|_fbc)/.test(name)) {
      const host = window.location.hostname;
      for (const domain of [
        "",
        host,
        `.${host.split(".").slice(-2).join(".")}`,
      ])
        document.cookie = `${name}=; Max-Age=0; path=/${domain ? `; domain=${domain}` : ""}`;
    }
  }
  loaded = { ga4: false, meta: false };
}
