/*
 * The Content-Security-Policy for every page. Scripts run only with this request's nonce, so an
 * injected <script> cannot run even if some text slipped through unescaped.
 *
 * Only exact hosts are added here: Tranzila's hosted page (form-action), the photo CDN (img-src),
 * Cloudflare's bot check (frame-src, when its keys are set) and, when switched on, the measuring tools (whose collection hosts Google documents as
 * wildcards; those are for sending data and images, never scripts).
 */
import { BOT_CHECK_HOST } from "./bot-check-config";

export type CspOptions = {
  nonce: string;
  isDev: boolean;
  /** Extra image hosts, such as the photo CDN. Exact origins only. */
  imageHosts?: readonly string[];
  /** Hosts for the measuring tools a visitor may agree to (see lib/analytics/config). */
  analytics?: { script: string[]; connect: string[]; img: string[] };
  /** Cloudflare's bot check is on: its box may show in a frame. */
  botCheck?: boolean;
};

export function buildCsp({
  nonce,
  isDev,
  imageHosts = [],
  analytics = { script: [], connect: [], img: [] },
  botCheck = false,
}: CspOptions): string {
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": [
      "'self'",
      `'nonce-${nonce}'`,
      "'strict-dynamic'",
      ...(isDev ? ["'unsafe-eval'"] : []),
      ...analytics.script,
    ],
    // Style elements need the nonce in production. Style attributes (React's style={...}, image
    // sizing) are allowed separately: they cannot run code.
    "style-src": ["'self'", isDev ? "'unsafe-inline'" : `'nonce-${nonce}'`],
    "style-src-attr": ["'unsafe-inline'"],
    "img-src": ["'self'", "blob:", "data:", ...imageHosts, ...analytics.img],
    "font-src": ["'self'"],
    "connect-src": ["'self'", ...analytics.connect],
    "media-src": ["'self'"],
    "frame-src": botCheck ? [BOT_CHECK_HOST] : ["'none'"],
    "worker-src": ["'self'", "blob:"],
    "manifest-src": ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    // Tranzila's hosted page is opened by posting a form to it; other providers are links.
    "form-action": ["'self'", "https://directng.tranzila.com"],
    "frame-ancestors": ["'none'"],
  };
  const policy = Object.entries(directives).map(
    ([name, values]) => `${name} ${values.join(" ")}`,
  );
  if (!isDev) policy.push("upgrade-insecure-requests");
  return policy.join("; ");
}

/** 128 random bits, base64. A fresh one for every request. */
export function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
