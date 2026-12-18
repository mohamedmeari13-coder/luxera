import { NextResponse, type NextRequest } from "next/server";
import { LOCALE_COOKIE } from "@/i18n/config";
import { localizePath, negotiateLocale, splitLocale } from "@/i18n/negotiate";
import {
  REFERRAL_COOKIE,
  REFERRAL_DAYS,
  referralFrom,
} from "@/lib/marketing/referral-link";
import { analyticsConfig, analyticsHosts } from "@/lib/analytics/config";
import { botCheckConfig } from "@/lib/security/bot-check-config";
import { buildCsp, createNonce } from "@/lib/security/csp";
import {
  ORIGIN_HEADER,
  cameThroughCdn,
  originSecret,
} from "@/lib/security/origin";

const ONE_YEAR = 60 * 60 * 24 * 365;

/*
 * Runs before every page:
 * 1. Addresses without a language (/, /c/rings) are sent to the visitor's language (/he/c/rings):
 *    their remembered choice, else their browser's languages, else English.
 * 2. Visiting a language address remembers that language.
 * 3. Every page gets a fresh CSP nonce.
 * 4. An invite link (?ref=CODE) is remembered for the account created in this browser.
 * The admin panel (/admin) is in English only: it gets its nonce and is kept out of search engines.
 * With ORIGIN_SECRET set, a page asked for without Cloudflare's secret header is refused first.
 */
export function proxy(request: NextRequest) {
  if (!cameThroughCdn(request.headers.get(ORIGIN_HEADER), originSecret()))
    return new NextResponse("Forbidden", {
      status: 403,
      headers: { "Cache-Control": "no-store" },
    });
  // A link's prefetch needs nothing more (no nonce, language or cookie): it is never shown itself.
  if (isPrefetch(request)) return NextResponse.next();
  const { pathname, search } = request.nextUrl;
  if (pathname === "/admin" || pathname.startsWith("/admin/"))
    return withNonce(request, null);
  const { locale } = splitLocale(pathname);

  if (!locale) {
    const target = negotiateLocale(
      request.cookies.get(LOCALE_COOKIE)?.value,
      request.headers.get("accept-language"),
    );
    const url = request.nextUrl.clone();
    url.pathname = localizePath(target, pathname === "/" ? "/" : pathname);
    url.search = search;
    // Temporary: the answer depends on who is asking.
    const response = NextResponse.redirect(url, 307);
    response.headers.set("Vary", "Accept-Language, Cookie");
    rememberReferral(request, response);
    return response;
  }

  const response = withNonce(request, locale);
  if (request.cookies.get(LOCALE_COOKIE)?.value !== locale) {
    response.cookies.set(LOCALE_COOKIE, locale, {
      path: "/",
      maxAge: ONE_YEAR,
      sameSite: "lax",
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
    });
  }
  rememberReferral(request, response);
  return response;
}

function isPrefetch(request: NextRequest): boolean {
  return (
    request.headers.has("next-router-prefetch") ||
    request.headers.get("purpose") === "prefetch"
  );
}

function rememberReferral(request: NextRequest, response: NextResponse) {
  const code = referralFrom(request.nextUrl.searchParams.get("ref"));
  if (!code) return;
  response.cookies.set(REFERRAL_COOKIE, code, {
    path: "/",
    maxAge: REFERRAL_DAYS * 24 * 60 * 60,
    sameSite: "lax",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
  });
}

function withNonce(request: NextRequest, locale: string | null) {
  const nonce = createNonce();
  const csp = buildCsp({
    nonce,
    isDev: process.env.NODE_ENV === "development",
    // The admin panel never loads measuring tools.
    analytics: locale ? analyticsHosts(analyticsConfig()) : undefined,
    // The store's forms only; the panel has its own sign-in protection.
    botCheck: locale !== null && botCheckConfig() !== null,
  });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  if (locale) requestHeaders.set("x-locale", locale);
  else requestHeaders.delete("x-locale");
  requestHeaders.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  if (!locale) response.headers.set("X-Robots-Tag", "noindex, nofollow");
  return response;
}

export const config = {
  matcher: [
    {
      // Pages only: not the API, framework files, uploaded photos or any file with an extension
      // (icons, robots.txt, sitemap.xml).
      // Prefetches too, so none can skip the Cloudflare lock; they are let through at once.
      source: "/((?!api/|_next/|media/|.*\\.[a-zA-Z0-9]+$).*)",
    },
  ],
};
