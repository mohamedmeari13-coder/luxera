import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";
import { buildCsp, createNonce } from "@/lib/security/csp";
import {
  ORIGIN_HEADER,
  UNVERIFIED_ADDRESS,
  cameThroughCdn,
  clientAddress,
} from "@/lib/security/origin";

const directive = (policy: string, name: string) =>
  policy.split("; ").find((part) => part.startsWith(`${name} `)) ?? "";

describe("Content-Security-Policy", () => {
  const production = buildCsp({ nonce: "abc123", isDev: false });

  it("lets scripts run only with the nonce", () => {
    const scripts = directive(production, "script-src");
    expect(scripts).toContain("'nonce-abc123'");
    expect(scripts).toContain("'strict-dynamic'");
    expect(scripts).not.toContain("unsafe-inline");
    expect(scripts).not.toContain("unsafe-eval");
  });

  it("blocks framing, plugins and foreign form targets", () => {
    expect(directive(production, "frame-ancestors")).toBe(
      "frame-ancestors 'none'",
    );
    expect(directive(production, "object-src")).toBe("object-src 'none'");
    expect(directive(production, "form-action")).toBe(
      "form-action 'self' https://directng.tranzila.com",
    );
    expect(directive(production, "base-uri")).toBe("base-uri 'self'");
    expect(production).toContain("upgrade-insecure-requests");
  });

  it("relaxes only what development tools need", () => {
    const dev = buildCsp({ nonce: "n", isDev: true });
    expect(directive(dev, "script-src")).toContain("'unsafe-eval'");
    expect(dev).not.toContain("upgrade-insecure-requests");
  });

  it("makes a different nonce every time", () => {
    const nonces = new Set(Array.from({ length: 50 }, createNonce));
    expect(nonces.size).toBe(50);
    for (const nonce of nonces) expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
  });
});

describe("proxy", () => {
  const request = (path: string, headers: Record<string, string> = {}) =>
    new NextRequest(new URL(path, "http://localhost:3040"), { headers });

  it("sends an address without a language to the visitor's language, keeping the query", () => {
    const response = proxy(
      request("/c/rings?sort=new", { "accept-language": "he-IL,he;q=0.9" }),
    );
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "http://localhost:3040/he/c/rings?sort=new",
    );
  });

  it("uses the remembered language before the browser's", () => {
    const response = proxy(
      request("/", { "accept-language": "he-IL", cookie: "lux_locale=ar" }),
    );
    expect(response.headers.get("location")).toBe("http://localhost:3040/ar");
  });

  it("falls back to English", () => {
    const response = proxy(request("/"));
    expect(response.headers.get("location")).toBe("http://localhost:3040/en");
  });

  it("adds a CSP with a nonce to pages and remembers the language", () => {
    const response = proxy(request("/he/brand"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-security-policy")).toMatch(
      /script-src 'self' 'nonce-[^']+' 'strict-dynamic'/,
    );
    expect(response.headers.get("set-cookie")).toMatch(/lux_locale=he/);
    expect(response.headers.get("set-cookie")).toMatch(/HttpOnly/i);
  });

  it("does not set the cookie again when it already matches", () => {
    const response = proxy(request("/he", { cookie: "lux_locale=he" }));
    expect(response.headers.get("set-cookie")).toBeNull();
  });
});

describe("locked to Cloudflare (ORIGIN_SECRET)", () => {
  const secret = "s".repeat(40);
  const request = (path: string, headers: Record<string, string> = {}) =>
    new NextRequest(new URL(path, "http://localhost:3040"), { headers });
  const lookup =
    (headers: Record<string, string>) =>
    (name: string): string | null =>
      headers[name] ?? null;

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("refuses pages asked for without Cloudflare's secret, and serves them with it", () => {
    vi.stubEnv("ORIGIN_SECRET", secret);
    for (const path of ["/en", "/he/shop", "/admin/sign-in", "/"]) {
      const refused = proxy(request(path));
      expect(refused.status, path).toBe(403);
      expect(proxy(request(path, { [ORIGIN_HEADER]: "wrong" })).status).toBe(
        403,
      );
    }
    const served = proxy(request("/en", { [ORIGIN_HEADER]: secret }));
    expect(served.status).toBe(200);
    expect(served.headers.get("content-security-policy")).toBeTruthy();
  });

  it("refuses a link prefetch without the secret too, and lets it through with it", () => {
    vi.stubEnv("ORIGIN_SECRET", secret);
    for (const headers of <Array<Record<string, string>>>[
      { "next-router-prefetch": "1" },
      { purpose: "prefetch" },
    ]) {
      expect(proxy(request("/en", headers)).status).toBe(403);
      const passed = proxy(
        request("/en", { ...headers, [ORIGIN_HEADER]: secret }),
      );
      expect(passed.status).toBe(200);
      // Nothing more is done for a prefetch: no nonce, no cookie.
      expect(passed.headers.get("content-security-policy")).toBeNull();
      expect(passed.headers.get("set-cookie")).toBeNull();
    }
  });

  it("answers everyone when no secret is set", () => {
    vi.stubEnv("ORIGIN_SECRET", "");
    expect(proxy(request("/en")).status).toBe(200);
  });

  it("compares the secret exactly", () => {
    expect(cameThroughCdn(secret, secret)).toBe(true);
    expect(cameThroughCdn(secret.slice(1), secret)).toBe(false);
    expect(cameThroughCdn(`${secret}x`, secret)).toBe(false);
    expect(cameThroughCdn(null, secret)).toBe(false);
    expect(cameThroughCdn(null, null)).toBe(true);
  });

  it("trusts the visitor's address only from Cloudflare", () => {
    // Through Cloudflare: its CF-Connecting-IP.
    expect(
      clientAddress(
        lookup({ [ORIGIN_HEADER]: secret, "cf-connecting-ip": "203.0.113.7" }),
        secret,
      ),
    ).toBe("203.0.113.7");
    // Straight to the host, claiming an address: all such requests share one address.
    for (const headers of <Array<Record<string, string>>>[
      { "cf-connecting-ip": "198.51.100.1" },
      { "x-forwarded-for": "198.51.100.2" },
      { [ORIGIN_HEADER]: "guess", "cf-connecting-ip": "198.51.100.3" },
    ])
      expect(clientAddress(lookup(headers), secret)).toBe(UNVERIFIED_ADDRESS);
    // Not locked: the host's headers, as before.
    expect(
      clientAddress(lookup({ "x-forwarded-for": "192.0.2.5, 10.0.0.1" }), null),
    ).toBe("192.0.2.5");
    expect(clientAddress(lookup({}), null)).toBeNull();
    expect(
      clientAddress(lookup({ "cf-connecting-ip": "x".repeat(65) }), null),
    ).toBeNull();
  });
});
