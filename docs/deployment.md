# Deployment

How to put LUXÉRA online, in order. **Nothing is deployed yet.** Going online needs the owner's own
accounts (hosting, database, domain, Cloudflare, email) and the owner's go-ahead.

What has been tried on this computer:

- a production build with the database unreachable (`npm run build` never opens the database);
- `npm start` with every page, the health check, the admin sign-in, `npm run db:migrate` and `npm run jobs`;
- the restricted database login (`scripts/app-role.sql`), against a fresh database in the tests, and the
  whole test suite run under that login.

What has **not** been tried yet, because it needs the accounts: a real host, a real Postgres server,
Cloudflare in front, a real domain and its certificate. Check each step below on the staging copy first.

## What the shop needs

| Piece          | What                                                      | Notes                                                                                                                                            |
| -------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| App host       | Node.js 22, runs `npm` commands, gives the app a `PORT`   | Railway, Render, Fly.io or a VPS all fit. At least 1 GB of memory (photo uploads are resized in memory).                                         |
| Database       | Managed Postgres 15 or newer, with point-in-time restore  | Neon fits: it gives a pooled and a direct address. Product photos are kept in the database too, so plan on a few hundred MB per thousand photos. |
| Domain and CDN | The shop's domain on Cloudflare (DNS, CDN, WAF)           | Free plan is enough to start.                                                                                                                    |
| Scheduler      | Something that calls `POST /api/jobs/run` every 5 minutes | The host's cron, or GitHub Actions.                                                                                                              |
| Email          | An SMTP provider for order and account emails             | Postmark, Amazon SES, Mailgun… (see `.env.example`).                                                                                             |

Payments, carriers, tax documents, SMS and WhatsApp each wait for their own accounts; the shop runs
without them and shows each as "awaiting credentials" in the panel.

## Two copies: staging and production

Run two separate copies, each with its own database and its own keys:

- **staging** (`APP_ENV=staging`, e.g. `staging.yourdomain`): every provider in TEST mode
  (`PAYMENTS_MODE=test`, `SHIPPING_MODE=test`), messages reach only `MESSAGES_TEST_RECIPIENTS`, search
  engines are asked to stay away. Try every release here first.
- **production** (`APP_ENV=production`): the live shop. Live payments and live shipping are refused on
  any other `APP_ENV`.

Never copy the production database into staging: it holds customers' personal details.

## 1. Database

1. Create the Postgres database (in Neon: a project in the region nearest the host, e.g. Frankfurt).
2. Note its two addresses for the **owner** login: the pooled one and the direct (unpooled) one.
3. Create the shop's own login, `luxera_app`, with a long random password (Neon: Roles, New role;
   or `CREATE ROLE luxera_app LOGIN PASSWORD '…';`). Keep the password in a password manager only.
4. On your computer, run the migrations once with the owner's direct address:

   ```powershell
   $env:DATABASE_MIGRATION_URL = "<owner, direct address>"; npm run db:migrate
   ```

5. Apply `scripts/app-role.sql` as the owner (Neon: SQL Editor, paste the file, Run). It gives
   `luxera_app` the right to read and change rows, and nothing else: it can't drop or alter tables,
   switch off the triggers that protect the audit log and payment trail, or change either of them.
6. Load the reference data (countries, currencies, roles, permissions) and create the first staff owner:

   ```powershell
   $env:DATABASE_URL = "<luxera_app, pooled address>"; $env:APP_URL = "https://yourdomain"; npm run db:seed
   ```

   ```powershell
   npm run staff -- add owner@yourdomain --name "Owner" --role owner
   ```

   It prints a one-time invitation link (72 hours) for `APP_URL`; open it to set the password and the
   authenticator app. The host's own console works too, since it already has every setting. Then
   close that PowerShell window, so the addresses don't stay in it.

## 2. Settings on the host

Copy every setting from `.env.example` into the host's settings (never into a file in the repository).
The ones a deployed shop refuses to start without:

| Setting        | Value                                                              |
| -------------- | ------------------------------------------------------------------ |
| `APP_ENV`      | `production` (or `staging`)                                        |
| `APP_URL`      | `https://yourdomain`, no trailing slash                            |
| `DATABASE_URL` | the **luxera_app** login on the **pooled** address                 |
| `AUTH_SECRET`  | 32 or more random characters, different for staging and production |

Once Cloudflare is in front (section 5): `ORIGIN_SECRET`.

Also: `DATABASE_MIGRATION_URL` (owner, direct address) where migrations run; `JOBS_SECRET` (32+
random characters); `NODE_ENV=production` (most hosts set it). Each provider's keys go in when that
provider is ready, TEST keys on staging and LIVE keys on production, never mixed.

Random values can be made with:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

## 3. Build, migrate, start

| Host step                               | Command                                                                           |
| --------------------------------------- | --------------------------------------------------------------------------------- |
| Install                                 | `npm ci`                                                                          |
| Build                                   | `npm run build`                                                                   |
| Before each release starts (pre-deploy) | `npm run db:migrate`                                                              |
| Start                                   | `npm start` (listens on the host's `PORT`)                                        |
| Health check                            | `GET /api/health`: 200 `{"status":"ok"}`, or 503 when the database doesn't answer |

The build never opens the database, so it works even where the database is only reachable at run time.
Migrations only add; a release whose migration fails does not start, and the previous one keeps serving.

## 4. Background jobs

Every 5 minutes the scheduler calls:

```
POST https://yourdomain/api/jobs/run
Authorization: Bearer <JOBS_SECRET>
```

It re-checks open payments, expires unpaid orders, tracks parcels, issues missing tax documents, sends
waiting messages, queues security alerts for staff and clears old records. Without `JOBS_SECRET` the
address answers 404. `npm run jobs` does the same work from a terminal.

With GitHub Actions, a scheduled workflow can run `curl` with the secret stored in the repository's
secrets; GitHub may run it a few minutes late, which these jobs tolerate.

## 5. Cloudflare

1. Add the domain to Cloudflare and point it at the host, with the orange cloud (proxied) on.
2. SSL/TLS: **Full (strict)**, "Always use HTTPS" on, minimum TLS 1.2.
3. Security, WAF: turn on the Cloudflare managed rules (free plan: the free managed ruleset).
4. A rate-limiting rule as an outer fence: e.g. more than 100 requests in 10 seconds from one address
   to `/*/account/*` or `/admin/*`, then block for a minute. The shop has its own per-form limits
   behind this.
5. **Leave these addresses unchallenged** (no "Under Attack" or bot challenge): payment providers,
   carriers and Meta call them, and can't solve a challenge:
   `/api/payments/*`, `/api/shipping/*`, `/api/messages/*`, `/api/jobs/run`, `/api/health`.
   Each of them checks its caller itself (signatures, secrets).
6. Caching: Cloudflare keeps `/_next/static/*` and `/media/*` for a year (the shop marks them
   immutable). Pages are never cached (each carries its own security nonce): leave "Cache Everything" off.
7. **Lock the shop to Cloudflare.** The host also gives the app its own address (for example
   `….up.railway.app`); a request sent there skips the firewall above and can pretend to come from any
   visitor address. Make a random secret (the command in section 2), then in Cloudflare: Rules,
   Transform Rules, Modify Request Header, a rule for all incoming requests that **sets** the header
   `X-Origin-Secret` to the secret. Once the rule is saved, set `ORIGIN_SECRET` to the same secret on
   the host. Pages asked for without it then answer 403, and the attempt limits trust visitor
   addresses only from Cloudflare. Check that `https://yourdomain/en` still opens, and that the host's
   own address now answers 403. (`/api/health` and the provider addresses stay open: each checks its
   caller itself.)
8. Bot check: in Turnstile, add a widget for the domain and set `TURNSTILE_SITE_KEY` and
   `TURNSTILE_SECRET_KEY` (see `.env.example`). Name Cloudflare Turnstile in the privacy policy.
9. HTTPS everywhere: the shop tells browsers to use only HTTPS for two years, on the domain **and its
   subdomains**. Make sure every subdomain serves HTTPS before launch. Submit the domain to the browser
   preload list (hstspreload.org) only after a month of running well; leaving the list later takes months.

## 6. Watching it

- An uptime monitor (UptimeRobot, Better Stack…) on `https://yourdomain/api/health` every minute,
  alerting the owner by email or SMS.
- Server errors appear in the admin panel under Security, "Server problems". Red alerts (errors, many
  failed payments, sign-in attacks) are also emailed to staff who can see the Security page, at most
  once a day each, once email is set up.
- GitHub: `.github/workflows/checks.yml` runs the security audit, types, code rules, tests, a
  build and the browser tests on every change; `.github/dependabot.yml` proposes library updates, security fixes first.

## Launch checklist

- [ ] Staging runs the release, with TEST payments tried end to end for each provider in use.
- [ ] `/api/health` answers 200 on production; the uptime monitor is on.
- [ ] `APP_ENV=production`, `PAYMENTS_MODE=live` only after the TEST runs passed, LIVE keys in place.
- [ ] `DATABASE_URL` uses `luxera_app`, not the owner.
- [ ] A backup restore has been practised once (`docs/backup-and-recovery.md`).
- [ ] The scheduler calls `/api/jobs/run` (check the panel's message log moving).
- [ ] Policy pages (terms, privacy, returns, shipping) published in every language offered, checked
      by a lawyer for the markets you sell to.
- [ ] Staff accounts each with their own login and authenticator app; nobody shares one.
