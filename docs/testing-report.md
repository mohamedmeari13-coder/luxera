# Testing report

Phase I, 18 December 2026, on the owner's Windows computer. Everything ran against this computer's
copy of the shop: the local database (PGlite, real Postgres compiled to WebAssembly) and sample products.
No real payment, parcel, email, SMS or WhatsApp message was sent: those services wait for the owner's
accounts, and each is marked "awaiting credentials" in the panel until then.

## Summary

| Check                                                                 | Result                                                               |
| --------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Automated tests (`npm run check`: types, code rules, tests)           | **All pass**: see the last section for the count                     |
| Browser tests (`npm run test:e2e`: Playwright in Chrome)              | **23 pass**: 21 at desktop size, 2 at phone size                     |
| Production build, with no database reachable                          | Passes                                                               |
| Lighthouse, 6 key pages, phone settings                               | Performance 100, accessibility 100, best practices 100 on every page |
| Load test, 10 visitors at once for 20 s                               | 498 pages, 0 errors, median 0.4 s                                    |
| Known security problems in shipped libraries (`npm audit --omit=dev`) | 0                                                                    |
| The shop's database login, restricted                                 | The whole test suite passed under it                                 |

## The spec's list (phase 16)

"Logic" means automated tests drive the shop's real code against a real Postgres engine, with the
outside service replaced by messages shaped like the provider's documentation. "Browser" means the step
was done by hand in the browser on this computer. "E2E" means an automated browser test (`e2e/`) does it
in Chrome on every run.

| #   | What                     | How it was tested                                                                                                                                     | Still to do with real accounts                             |
| --- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| 1   | Registration             | Logic (`account`, `auth`), browser and E2E (a new account, confirmed from the local outbox), bot check with Cloudflare's test keys                    |                                                            |
| 2   | Login                    | Logic, browser, E2E (wrong password refused; staff code: a used or wrong one refused); two-step sign-in, lockout, leaked-password refusal             |                                                            |
| 3   | Password reset           | Logic, browser (reset link from the local outbox)                                                                                                     | Real email delivery                                        |
| 4   | Language switching       | Logic (`negotiate`, `i18n`: every language has every text), browser (query kept, missing articles redirect), E2E (same piece in another language)     |                                                            |
| 5   | RTL and LTR              | Browser in Arabic and Hebrew on every page type; E2E (direction of each language)                                                                     |                                                            |
| 6   | Product browsing         | Logic (`catalog`, `search`), browser, E2E (shop, product page, search)                                                                                |                                                            |
| 7   | Product variants         | Logic (`catalog`, `pricing`), browser, E2E (a metal chosen and carried to the bag)                                                                    |                                                            |
| 8   | Cart                     | Logic (`bag`), browser, E2E (add, quantity, remove)                                                                                                   |                                                            |
| 9   | Checkout                 | Logic (`checkout`, `tax`, `money-and-markets`), browser and E2E up to the payment step, which says no provider is on and shows no Pay button          | A paid order end to end                                    |
| 10  | Successful test payments | Logic: each of the 6 providers' confirmations, signed like the real ones (`payments`, `payment-adapters`)                                             | Each provider's sandbox                                    |
| 11  | Failed test payments     | Logic: declines, expiry, held stock released                                                                                                          | Each provider's sandbox                                    |
| 12  | Duplicate webhook events | Logic: a repeated event is answered "duplicate" and changes nothing                                                                                   |                                                            |
| 13  | Refunds                  | Logic: full and partial, never more than paid                                                                                                         | Each provider's sandbox                                    |
| 14  | Shipping                 | Logic: live-rate quotes, labels, customs (`shipping`, `shipping-adapters`)                                                                            | Each carrier's sandbox                                     |
| 15  | Tracking updates         | Logic: pushes and the tracking job, each push stored once                                                                                             | Each carrier's sandbox                                     |
| 16  | Email delivery           | Logic (`messages`): templates in 3 languages, consent, outbox, retries; browser via the local outbox                                                  | A real SMTP provider                                       |
| 17  | WhatsApp                 | Logic: templates, signatures on Meta's reports, consent                                                                                               | Meta's approval and a real number                          |
| 18  | Admin permissions        | Logic (`admin`, `staff`, `security`): every permission refused without its role; browser; E2E (staff pages refused without a sign-in)                 |                                                            |
| 19  | Inventory updates        | Logic: adjustments, holds, sales, CSV import, low-stock                                                                                               |                                                            |
| 20  | Mobile                   | Lighthouse phone runs (no layout shift on 5 of 6 pages; 0.035 on the bag page, well under the 0.1 limit); browser and E2E at phone width              |                                                            |
| 21  | SEO                      | Logic (sitemap, robots, structured data); Lighthouse: every check passes except "blocked from indexing", which is deliberate on a non-production copy | Search Console after launch                                |
| 22  | Performance              | Lighthouse and load test below                                                                                                                        | Real-visitor figures (Core Web Vitals in GA4) after launch |
| 23  | Security                 | `security`, `security-headers`, `database-roles`, `database`, `health` tests; E2E (`security.spec.ts`); `docs/security.md`                            | A penetration test on staging                              |

Test kinds asked for: **unit** and **integration** tests (Vitest, 29 files), **API** tests (webhooks,
jobs, health, unsubscribe, through their handlers, and over HTTP in `e2e/security.spec.ts`),
**security** tests (above), a **load** test (`npm run load-test`), and **end-to-end** tests: by hand in
the browser in every phase, and automated with Playwright (below).

## Browser tests (end to end)

`npm run test:e2e` builds the shop, then Playwright 1.66 drives the Chrome already installed on the
computer (no browser is downloaded). `scripts/e2e-server.ts` starts a throwaway copy of the built shop on
port 3045, with its own database in `.data/e2e` (emptied on every start, demo catalogue loaded) and every
setting from `.env.example` blanked, so no key on the computer can reach it. It also invites one staff
member with `npm run staff -- add`.

| File                  | What a visitor does                                                                                                                                                         |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shopping.spec.ts`    | From the home page to a product, a metal chosen, the bag, the three checkout steps to the payment step, which stops honestly; quantity and remove in the bag; search        |
| `languages.spec.ts`   | English left to right, Arabic and Hebrew right to left; changing language on a product page; shekels first, then pounds kept after a reload; euros for a visitor in Germany |
| `account.spec.ts`     | Sign-up, the confirmation email from the local outbox, sign-in, a wrong password refused, the sign-in cookie hidden from scripts, sign-out; account pages ask for sign-in   |
| `staff.spec.ts`       | The invitation link, a password, the authenticator key typed in, the admin overview and products; signing in again where a used code is refused and a fresh one accepted    |
| `security.spec.ts`    | Security headers and a new script nonce on every page; health check; staff pages redirect; payment, carrier and job addresses closed; a payment return proves nothing       |
| `phone.phone.spec.ts` | Hebrew home page and a product page no wider than a phone screen; the phone menu opens; a piece goes into the bag                                                           |

Any error a page throws or logs fails the test, so a script blocked by the security policy can't pass
unnoticed; a planted error was used to confirm this. 23 tests, about one minute. The developer's own
local database was not touched. The same tests run in the automatic checks on GitHub
(`.github/workflows/checks.yml`), in the Chrome that GitHub's servers already have; that part runs
once the code is on GitHub.

## Speed

### Lighthouse 13.9 (phone, simulated slow 4G, production build)

| Page                            | Performance | Largest paint | Blocking time | Layout shift |
| ------------------------------- | ----------- | ------------- | ------------- | ------------ |
| /en (home)                      | 100         | 0.9 s         | 40 ms         | 0            |
| /he (home, Hebrew)              | 100         | 0.9 s         | 40 ms         | 0            |
| /en/shop                        | 100         | 1.1 s         | 60 ms         | 0            |
| /he/product/pearl-drop-earrings | 100         | 1.1 s         | 50 ms         | 0            |
| /en/account/sign-in             | 100         | 0.9 s         | 40 ms         | 0            |
| /ar/bag                         | 100         | 0.9 s         | 40 ms         | 0.035        |

Accessibility and best practices: 100 on every page. Fixed during this check: the logo link's spoken name
now contains its visible letters; the main picture of product, shop, banner and article pages is
fetched first (`fetchPriority="high"`); the error page no longer sends every language's wording to every
visitor (script on a product page went from 194 KB to 165 KB, compressed).

Left as they are, on purpose: the browser's back/forward cache is off because each page carries its own
security key (CSP nonce); one 14 KB stylesheet blocks the first paint, which is normal; about 14 KB of
older-browser support code is inside Next.js itself.

### Server

| Measure                                       | Result                                                          |
| --------------------------------------------- | --------------------------------------------------------------- |
| Time to first byte, one visitor               | 17–117 ms (home 80–117 ms, sign-in 17–40 ms)                    |
| Page size, compressed                         | 12–19 KB of HTML; 165 KB of script on a product page            |
| Load: 10 visitors at once, 20 s, 7 page types | 498 pages, 0 errors, 25 a second, median 0.40 s, slowest 0.75 s |

A CPU profile under that load showed about half the server's time inside the local database
(WebAssembly), which a live shop doesn't use: there Postgres runs on its own server. The shop's own work
is about 18 ms a page, so one server process should manage roughly 50 pages a second, and more
processes can run side by side. Confirm with `npm run load-test` against staging once it exists.

Already in place: server rendering, WebP/AVIF images with lazy loading, fonts self-hosted and only the
Latin ones preloaded, code split per page, one-year caching of scripts, fonts and photos, database
indexes on every list and look-up, a connection pool (10 by default), and background jobs off the
request path. Not added: caching page data between visitors. Pages take 20–100 ms, and such caching
risks showing an old price or stock count after an edit; reconsider if staging shows slow pages.

## Database rights

`scripts/app-role.sql` was applied to a fresh database and the whole test suite run as that login: 401
tests passed. The only differences were expected ones: the audit-log test got "permission denied" one
step before the trigger's own refusal, and the rights test itself couldn't create a role while acting as
the restricted login.

## Not tested here

- Any provider's sandbox (payments, carriers, Morning, SMTP, Twilio, WhatsApp): waits for the owner's
  test keys, added by the owner to `.env.local`.
- A real host, a real Postgres server, Cloudflare and the domain: `docs/deployment.md`, on staging first.
- The nightly backup workflow and a restore: `docs/backup-and-recovery.md`, before launch.
- A penetration test from outside.

## Last full run

`npm run check` on 18 December 2026: type check and lint clean, **416 tests passed in 29 files**, none
failed or skipped. Formatting check clean. `npm run test:e2e:built` the same day: **23 browser tests
passed**, none failed or skipped.
