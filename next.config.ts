import type { NextConfig } from "next";

/*
 * Security headers that do not change per request live here. The Content-Security-Policy needs a
 * fresh nonce on every request, so it is set in src/proxy.ts instead.
 */
const staticSecurityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-site" },
  {
    key: "Permissions-Policy",
    // Payment stays allowed for the store itself: Apple Pay and Google Pay buttons need it.
    value:
      "camera=(), microphone=(), geolocation=(), browsing-topics=(), payment=(self)",
  },
  ...(process.env.NODE_ENV === "production"
    ? [
        {
          key: "Strict-Transport-Security",
          value: "max-age=63072000; includeSubDomains; preload",
        },
      ]
    : []),
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  serverExternalPackages: ["@electric-sql/pglite"],
  images: {
    formats: ["image/avif", "image/webp"],
    qualities: [70, 85],
  },
  async headers() {
    // The tab icons change only with a new version of the site: browsers may keep them a day.
    const iconCache = [
      { key: "Cache-Control", value: "public, max-age=86400" },
    ];
    return [
      { source: "/:path*", headers: staticSecurityHeaders },
      { source: "/favicon.ico", headers: iconCache },
      { source: "/icon.svg", headers: iconCache },
    ];
  },
};

export default nextConfig;
