# Security

What protects the shop, where each protection lives, and what is still the owner's or the host's to set
up. The target is OWASP ASVS 5.0 level 2. No shop can be made safe against every attack: this is a set of
layers, each checked by tests, that makes attacks harder, limits what one can reach, and makes it
visible. Keep it current: run the checks below after every change, and review this page twice a year.

## Layers

| Layer                    | What it does                                                                                                               | Where                                                       |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Cloudflare (once set up) | WAF managed rules, DDoS absorption, outer rate limit, HTTPS, CDN                                                           | `docs/deployment.md` §5                                     |
| Origin lock              | Pages refuse requests that didn't come through Cloudflare; visitor addresses are trusted only from Cloudflare              | `src/lib/security/origin.ts`, `ORIGIN_SECRET`               |
| Headers                  | Strict CSP with a fresh nonce per page, no framing, HSTS (2 years, subdomains), nosniff, referrer and permissions policies | `src/proxy.ts`, `src/lib/security/csp.ts`, `next.config.ts` |
| Bot check                | Cloudflare Turnstile on sign-in, registration, password reset, confirmation resend, contact and newsletter                 | `src/lib/security/bot-check.ts`                             |
| Attempt limits           | Per address and per account/email/bag, kept in the database so every server shares them                                    | `src/lib/security/rate-limit.ts`                            |
| Accounts                 | scrypt passwords, leaked-password check, optional two-step sign-in, revocable sessions                                     | `src/lib/auth`                                              |
| Staff                    | Password plus authenticator app for everyone, lockout, roles with explicit permissions, every action logged                | `src/lib/staff`, `src/lib/auth/permissions.ts`              |
| Database                 | The shop's login can't change tables or evidence; triggers keep the audit log and payment trail append-only                | `scripts/app-role.sql`, `drizzle/0001_*`                    |
| Watching                 | Server errors logged, security alerts on the panel and by email                                                            | `src/lib/monitoring`, Security page                         |
| Recovery                 | Point-in-time restore plus nightly encrypted copies                                                                        | `docs/backup-and-recovery.md`                               |

## By ASVS area

**Done** = built and tested here. **Host** = a setting at Cloudflare, the host or the database provider.
**Owner** = needs the owner's accounts or decision.

| Area                                 | Status      | How                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------ | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Encoding and injection (V1)          | Done        | Every database query is parameterised by Drizzle (the two `sql.raw` uses are fixed column names). React escapes all output; `dangerouslySetInnerHTML` is banned by a lint rule. Links from outside (payment pages, tax documents) must be plain `https:` (`httpsUrl`).                                                                                                                  |
| Validation and business logic (V2)   | Done        | Zod on every server action and API route. Prices, stock, discounts and totals are worked out on the server; an order is paid only on the provider's verified word, never on a browser redirect. Stock is held per order and released when an order expires.                                                                                                                             |
| Web front end (V3)                   | Done        | CSP: scripts only with the page's nonce (`strict-dynamic`), `frame-ancestors 'none'`, `form-action 'self'`, `object-src 'none'`; Google, Meta and Cloudflare are added only when their feature is on. Cookies `HttpOnly`, `Secure` in production, `SameSite=Lax` (customers) or `Strict` (staff). Server actions only accept same-origin requests (Next.js checks Origin against Host). |
| API and web service (V4)             | Done        | Webhooks are verified per provider (signatures, provider look-ups) and limited per address; the jobs address needs a 32+ character secret compared in constant time; `/api/health` says only "ok" or "unavailable".                                                                                                                                                                     |
| File handling (V5)                   | Done        | Photo uploads: size cap, decoded and re-encoded to WebP by sharp (camera and location data dropped, decompression bombs refused), served with `Content-Security-Policy: sandbox` and `nosniff`.                                                                                                                                                                                         |
| Authentication (V6)                  | Done        | scrypt (N=2^15, r=8, p=3). New passwords are refused if common or known from data leaks (Pwned Passwords, k-anonymity: only 5 characters of a hash leave the server). Customers may turn on two-step sign-in (authenticator app, 10 single-use backup codes). Staff must use an authenticator app. Sign-up and reset never reveal whether an email exists.                              |
| Session management (V7)              | Done        | Sessions live in the database, so they can be ended; tokens are random (32 bytes) and only their SHA-256 is stored. Resetting a password ends every session and changing it ends all the others; customers can also sign out their other devices themselves, and suspending or deleting an account ends all its sessions.                                                               |
| Authorization (V8)                   | Done        | Staff permissions come only from roles (`role_permissions`); every admin action and page checks its permission on the server (`guarded`). Customers reach only their own orders, addresses and data; order links carry a private key.                                                                                                                                                   |
| Self-contained tokens (V9)           | n/a         | No JWTs are used.                                                                                                                                                                                                                                                                                                                                                                       |
| OAuth (V10)                          | n/a         | No social sign-in.                                                                                                                                                                                                                                                                                                                                                                      |
| Cryptography (V11)                   | Done        | Authenticator secrets encrypted with AES-256-GCM under `AUTH_SECRET`. Card numbers and CVV are never seen or stored (hosted payment pages).                                                                                                                                                                                                                                             |
| Secure communication (V12)           | Host        | HTTPS only (HSTS); Cloudflare "Full (strict)". The shop refuses to start deployed with an `http://` address.                                                                                                                                                                                                                                                                            |
| Configuration (V13)                  | Done / Host | Secrets only in server settings, never `NEXT_PUBLIC_`; the server refuses to start with a missing or malformed setting; TEST and LIVE keys are separate and live mode only runs on production. No version headers. The database login has only the rights it needs.                                                                                                                     |
| Data protection (V14)                | Done        | Customers can delete their account (anonymised; orders kept for tax). Error records keep no query strings and blank out emails. Measuring tools load only after consent. Search engines are kept off non-production copies.                                                                                                                                                             |
| Secure coding and architecture (V15) | Done        | Dependencies audited on every change (`npm audit`), updates proposed weekly (Dependabot). Today: 0 known problems in what the shop ships; 4 moderate ones in a development tool (drizzle-kit's bundled esbuild, about its dev server, which this project doesn't run).                                                                                                                  |
| Logging and errors (V16)             | Done        | Audit log of staff and security events (append-only). Server errors are recorded with a reference shown to the visitor instead of details. Alerts: see below.                                                                                                                                                                                                                           |
| WebRTC (V17)                         | n/a         |                                                                                                                                                                                                                                                                                                                                                                                         |

## Alerts

The Security page in the admin panel lists, newest first:

- red: server errors in the last 24 hours; one address locking out several customer accounts; many
  customer lockouts in a day; 10 or more failed payments in a day; many failed staff sign-ins from one
  address; a staff account blocked after too many tries;
- amber: a customer account locked; an order with 3 or more failed payment tries; one email placing many
  orders; a few failed staff sign-ins; staff who haven't set up their authenticator app; only one person
  able to manage staff.

Red alerts are emailed (once email is set up) to staff who can see the Security page, at most once a
day per alert. The panel overview shows how many alerts are waiting.

## Known limits

- **Bot check fails open:** if Cloudflare's check can't be reached, forms still work (the attempt limits
  remain). A wrong or missing answer from the visitor is refused.
- **Before `ORIGIN_SECRET` is set**, per-address limits trust the address headers the host passes on.
  Per-account limits, the bot check and staff lockout don't depend on addresses.
- **Payment fraud:** the shop flags repeated failed payments and bursts of orders, and the payment
  providers run their own fraud checks (3-D Secure and risk scoring at the provider). There is no
  separate fraud-scoring service.
- **Not yet tested from outside:** no penetration test has been run against a deployed copy. Do one on
  staging before launch, and after big changes.

## Checks to run

| When              | What                                                                                                                    |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Every change      | `npm run check` (types, code rules, 400+ tests including the security ones), `npm run test:e2e`, `npm audit --omit=dev` |
| Every release     | Try it on staging first; read the Security page afterwards                                                              |
| Monthly           | Restore practice (`docs/backup-and-recovery.md`); review staff accounts and roles                                       |
| Twice a year      | Review this page against ASVS; rotate `JOBS_SECRET` and provider keys                                                   |
| If a secret leaks | Replace it at its provider and on the host at once; for `AUTH_SECRET`, every staff member sets up their app again       |
