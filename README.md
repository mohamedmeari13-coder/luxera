# LUXÉRA

International store for women's jewellery and accessories, in Arabic, Hebrew and English, with prices
in ILS, EUR, GBP and USD.

**Status: phases A to H of 9 done** (foundations; homepage and catalogue; customer accounts, the bag
and checkout; payments and orders; shipping and tracking; the admin panel and inventory; tax,
currencies and translations; messages, marketing, content, search engines and measuring). Payments are
built for six providers, shipping for five carriers and messages for three channels, but none has been
tried against the real service yet: that needs the owner's own accounts and test keys (see
[Payments](#payments), [Shipping](#shipping) and [Messages](#messages-marketing-and-content)). The store
is run from the admin panel at `/admin` (see [Admin panel](#admin-panel)). Phase I (security and
performance testing, deployment) is next. See the roadmap in
[docs/architecture.md](docs/architecture.md#phases).

## Run it on this computer

Needs Node.js 20.9 or newer. No database server is needed: a local Postgres (PGlite) is created in
`.data/` on first run.

```powershell
npm install
npm run db:seed:demo
npm run dev -- -p 3040
```

`db:seed:demo` adds the reference data, 16 sample products with drawn pictures and three sample
delivery zones (Israel, eleven euro countries, the United Kingdom) so checkout can be tried (developer
machines only). Use `npm run db:seed` instead for reference data alone. Stop the dev server before seeding: the
local database allows one program at a time.

Then open http://localhost:3040 (it redirects to `/en`, `/ar` or `/he` from the browser's language) and
http://localhost:3040/en/brand for the brand guide.

Account emails (confirm your email, reset your password) are not sent from this computer: they are kept
in the local outbox at http://localhost:3040/en/dev/outbox. That page does not exist on a deployed site,
where creating an account and resetting a password say they open soon until an email provider is
connected (see [Messages](#messages-marketing-and-content)).

## Payments

Six providers are built: Stripe, PayPal, PayPlus, Cardcom, Tranzila and Grow. Customers always pay on
the provider's own secure page; card details never reach this store. A provider appears at checkout
only when **both** are true:

1. its keys for the current mode are in `.env.local` (`PAYMENTS_MODE=test` uses the `*_TEST_*` keys,
   `live` the `*_LIVE_*` keys; `.env.example` lists every key and where to find it), and
2. it is switched on: `npm run payments -- enable stripe` (add `--live` for live mode).

`npm run payments` shows what is set up. With nothing set up, checkout says so and has no Pay button.

To try a provider on this computer with its **test** keys: add the keys, switch it on, restart
`npm run dev`, and pay with the provider's test card. Providers cannot reach `localhost` with their
webhooks, so on this computer the return page asks the provider directly, server to server, whether the
payment went through. On a deployed site, give each provider the webhook address
`<APP_URL>/api/payments/<provider>/webhook` as well.

Things to know:

- **Grow** takes shekels only, needs an Israeli mobile number, and only sends customers back to an
  `https` address that is not `localhost`: try it on a staging site.
- **Tranzila** and **Cardcom without its API password** cannot refund from here: refunds are made in
  their own back office.
- Pieces are held for 45 minutes while a customer pays. `npm run jobs` (or, on a deployed site, the
  host's scheduler calling `POST /api/jobs/run` with `JOBS_SECRET` every 5 minutes) re-checks open
  payments and lets unpaid orders expire, which puts their pieces back on sale.
- Order confirmation emails wait in the panel's Message log until an email provider is connected
  (see [Messages](#messages-marketing-and-content)). The order page is the confirmation.
- Tax is worked out at checkout from the tax rules switched on in the panel (none at first: see
  "Tax, currencies and store pages" below).

## Shipping

Five carriers are built. Two are booked by hand, because they publish no API a shop can use:

- **HFD** and **Israel Post**: book the parcel in the carrier's own system, then record its tracking
  number: `npm run shipping -- record LX-ABC234 --carrier hfd --tracking 123456789`. The customer gets
  an email and sees the number on the order page, with a link to the carrier's site. Their delivery
  prices are the store's own rates (the delivery zones), labelled as such at checkout.

Three are connected through their APIs, and each needs the owner's business account and keys:

- **DHL Express** (MyDHL API): live prices, labels with customs papers, tracking. MyDHL has no call to
  void a label, so a cancelled DHL parcel is cancelled in the store only (an unused label is not
  billed); returns are booked in MyDHL.
- **UPS** and **FedEx**: live prices, labels with customs papers, tracking, cancelling a label, return
  labels, and tracking pushes to `<APP_URL>/api/shipping/ups/webhook` and
  `<APP_URL>/api/shipping/fedex/webhook`.

A connected carrier's price appears at checkout only when its keys for the current `SHIPPING_MODE` are
in `.env.local`, it is switched on (`npm run shipping -- enable ups`), a delivery method uses it, and
the store's sending address and usual box are set:

```powershell
npm run shipping -- origin --name "LUXÉRA" --phone +97231234567 --line1 "Street 1" --city "Tel Aviv" --postal 6100000
```

```powershell
npm run shipping -- box --size 200x150x80 --weight 250
```

Then the carrier prices the real parcel (the box plus each piece's weight) for the customer's address,
and that price is charged. If the carrier does not answer, a piece has no weight, or its price cannot
be converted with the store's exchange rates, that delivery method is simply not offered: the store
never shows an invented price or delivery date. Carrier prices are kept for 30 minutes; if one changes
while the customer is on the payment step, the Pay button asks them to check the new total.

The order of work, once a carrier is connected:

1. The customer pays; only paid orders can be shipped (the database refuses otherwise).
2. `npm run shipping -- ship LX-ABC234 --carrier ups` books the parcel with the carrier's service the
   customer chose, saves the label in `.data/labels`, records the tracking number, marks the order
   shipped and emails the customer.
3. Every 5 minutes the host's scheduler (or `npm run jobs`, by hand on this computer) asks the
   carriers where parcels are, each parcel at most every two hours; UPS and FedEx pushes make that
   immediate. The order page shows each parcel's progress, the carrier's own delivery estimate and its
   history. When the carrier reports delivery, the order is marked delivered and the customer is
   emailed once.
4. `npm run shipping -- cancel LX-ABC234` voids a label not yet picked up;
   `npm run shipping -- return LX-ABC234 --carrier ups` makes a return label;
   `npm run shipping -- track LX-ABC234` asks the carrier now and prints the history.

Sending abroad needs each piece's weight, customs (HS) code and country of origin: the store refuses
to book an international parcel without them. The demo pieces have no country of origin.

## Admin panel

At http://localhost:3040/admin. Only staff can open it, each with their own password and an
authenticator app (Google Authenticator, Microsoft Authenticator, 1Password and the like) on their
phone; there is no way in without the app's six-digit code, and ten one-time backup codes are given
for a lost phone. Customers' accounts never open the panel.

The first owner is made from the command line, once:
`npm run staff -- add owner@example.com --name "Name" --role owner` prints a one-time link (valid 72 hours) to choose a password and set up the app. After that, owners
invite everyone else from the panel's Staff page, choosing their roles.

| Area       | What it does                                                                                                                                               |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Overview   | Sales, refunds, orders, average order, buyers, best sellers, sales by country, category and currency, low stock, what is waiting                           |
| Orders     | Search and filter; working views (to send, awaiting payment, money to give back); status steps; cancel; ask the provider; refunds; parcels; notes; papers  |
| Customers  | Profiles, their orders, addresses, notes, segments (new, no order, one, returning, lapsed, newsletter, suspended); suspend and reopen with a reason        |
| Products   | Create, edit, archive and delete; photos; translations in English, Arabic and Hebrew; variants with prices per currency and sale prices; CSV export/import |
| Categories | The category tree, names and addresses in all three languages, shown or hidden                                                                             |
| Inventory  | Stock per variant, running low and out of stock views; add received pieces, take away damaged ones, correct a count (with a reason); full history          |
| Content    | Store pages (terms, privacy, shipping, returns, cookies) in three languages; what still lacks Arabic or Hebrew text                                        |
| Settings   | Payment providers and carriers (on/off per TEST and LIVE, currencies, ways to pay), the sender address and box, delivery prices, the store name            |
| Tax        | Tax rules (switched on only after a recorded check), the business, tax documents from Morning, prices with or without tax per market, the tax report       |
| Currencies | Which currencies the shop offers, rounding of converted prices, exchange rates by hand or from the Bank of Israel                                          |
| Team       | Staff, roles and permissions; the security page with sign-ins, alerts and the activity log                                                                 |

Every action checks the person's permission on the server; a hidden button is never the protection.
Everything staff change is written to the activity log, where nobody can change an entry (the
database refuses). Keys are never typed into the panel: it shows only which ones are missing.

The order papers (`Order summary` and `Packing slip`, printable from a paid order) are not tax
invoices: tax documents come from Morning (below). Orders to another country also print a customs
commercial invoice.

## Tax, currencies and store pages

**Nothing here decides the law.** The store charges the rates the owner enters and confirms; have each
rate, the invoicing setup and the policy texts checked by an accountant and a lawyer for every country
you sell to.

- **Tax rules** (Settings → Tax): a rate for a country (or a whole market), for all pieces or one kind,
  from a date, with or without delivery. A new rule is off; "Record the check" (who checked it with the
  accountant, and when) comes before "Switch on". No rate is set in advance, so until one is switched on
  checkout charges no tax. Shelf prices include tax in Israel; per market you can choose to add it at
  checkout instead.
- **Parcels abroad**: each delivery method says who pays import duties (the customer on delivery, or the
  store). Checkout says it before payment. No duty amounts are estimated. Each piece needs its HS
  tariff code, country of origin and weight for the customs invoice.
- **Tax documents** (Israeli tax invoices / receipts and credit invoices) are issued by **Morning
  (Green Invoice)**, the store's registered invoicing software, when a payment is confirmed and after
  each refund. To connect it:
  1. Create an API key in your Morning account (Morning's own help explains where), one for the sandbox
     and one for the live account.
  2. Put them in `.env.local` (or the host's settings): `MORNING_TEST_CLIENT_ID` /
     `MORNING_TEST_CLIENT_SECRET`, and later `MORNING_LIVE_CLIENT_ID` / `MORNING_LIVE_CLIENT_SECRET`.
  3. In Settings → Tax, fill in the business details, then "Switch tax documents on".
     The connection follows Morning's published API and **has not yet been tried against its sandbox**:
     do that with test payments first. Morning writes Hebrew and English only.
- **Currencies** (Settings → Currencies): switch EUR, GBP or USD off and the shop stops offering it.
  Rates: "Fetch today's rates" takes the Bank of Israel's representative rates (no key needed), or type
  one as banks quote it. "Fetch automatically" lets the background job do it at most every three hours.
- **Store pages** (Content → Store pages): plain text, published in all three languages together, then
  linked in the shop's footer; published terms are linked under the payment button.

## Messages, marketing and content

**Messages.** Emails, text messages (Twilio) and WhatsApp (Meta) in all three languages: account emails,
order confirmed, shipped and delivered, refunds, phone codes, newsletter confirmation, bag reminders and
campaigns. Each channel needs the owner's own account; until its keys are set its messages wait in the
panel's Message log. Settings → Messages shows what is connected. Marketing goes only to people who
agreed, every marketing message has a one-click stop link, and customers choose under Account →
Messages. Outside production only the addresses in `MESSAGES_TEST_RECIPIENTS` are really messaged. The
setup steps and the three WhatsApp templates to submit to Meta are in
[docs/messages.md](docs/messages.md).

**Marketing** (panel → Marketing): discount codes, flash sales, points and referrals (off until switched
on), bag reminders (only for customers who ticked the box at checkout), newsletter campaigns, the
newsletter list, homepage banners.

**Content** (panel → Content): the About page and the policy pages, collections in the owner's order,
the journal and guides (articles with a cover photo), questions and answers by topic, and search and
sharing settings (Google and Bing verification codes, social profiles). Messages sent from the shop's
Contact page appear under Contact messages; they are answered by email from the store's mailbox (no
email is sent to the team when one arrives). Reviews are written from an arrived order, one per piece,
and show only after staff publish them.

**Search engines.** `sitemap.xml` lists every public page in each of its languages; `robots.txt` keeps
engines out of any copy that is not the live store. Pages carry canonical and language links, Open
Graph for sharing and structured data (products, breadcrumbs, articles, the organization).

**Measuring visits.** Google Analytics 4 and the Meta Pixel are built, and load only after a visitor
agrees (statistics and advertising asked separately). Set `GA4_MEASUREMENT_ID` and `META_PIXEL_ID` to
switch them on. In GA4, switch off "Page changes based on browser history events" under enhanced
measurement (the store reports its own page views), and use a separate property for a staging copy.
On this computer the consent banner shows, but events are only written to the browser console.

## Commands

| Command                       | What it does                                                                                                                                                                                   |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                 | Development server                                                                                                                                                                             |
| `npm run build` / `npm start` | Production build and server                                                                                                                                                                    |
| `npm run check`               | Type check, lint and all tests                                                                                                                                                                 |
| `npm run test:e2e`            | Build, then the browser tests (`e2e/`, Playwright in this computer's Chrome) on their own copy of the shop and database; `test:e2e:built` skips the build                                      |
| `npm test`                    | Tests only                                                                                                                                                                                     |
| `npm run db:generate`         | Write a new SQL migration after changing `src/db/schema`                                                                                                                                       |
| `npm run db:migrate`          | Apply migrations: `DATABASE_MIGRATION_URL` (the owner login) if set, else `DATABASE_URL`, else the local database                                                                              |
| `npm run db:seed`             | Add reference data (safe to run again)                                                                                                                                                         |
| `npm run db:seed:demo`        | Reference data plus the demo catalogue (local and test only; safe to run again)                                                                                                                |
| `npm run demo:art`            | Redraw the demo pictures in `public/demo`                                                                                                                                                      |
| `npm run payments`            | Show payment providers; `-- enable/disable/currencies/methods/installments`                                                                                                                    |
| `npm run shipping`            | Show carriers; `-- enable/disable/origin/box/ship/record/track/cancel/return`                                                                                                                  |
| `npm run jobs`                | The background jobs once, the same as `POST /api/jobs/run`: payments re-checked, unpaid orders expired, tracking, tax documents, rates, reminders, security alerts, clean-ups, queued messages |
| `npm run staff`               | List staff; `-- add/link/reset-app/disable/enable`, for the first owner or a lockout                                                                                                           |
| `npm run load-test`           | Many visitors at once reading pages; `-- --base <address> --visitors 10 --seconds 20` (local only unless `--confirm-host`)                                                                     |

## Settings

Copy `.env.example` to `.env.local` and fill in what you need. Nothing is required on a developer
machine. Secrets go only in `.env.local` or the host's settings screen, never in the code or in git.

## Documentation

- [Architecture](docs/architecture.md): stack, folders, request flow, payment/shipping/tax/message
  adapters, TEST and LIVE, security, phases
- [Design system](docs/design-system.md): logo, colour, type, hallmarks, components, photography, voice
- [Database](docs/database.md): every table, the rules the database enforces, backups
- [Messages](docs/messages.md): what is sent and when, consent, retries, setting up each channel, the
  WhatsApp templates
- [Security](docs/security.md): the layers, the OWASP ASVS check-list, alerts, known limits
- [Deployment](docs/deployment.md): going online step by step (database logins, host, Cloudflare,
  jobs, monitoring) and the launch checklist
- [Backup and recovery](docs/backup-and-recovery.md): point-in-time restore, nightly encrypted copies,
  restoring, monthly practice
- [Addresses for other systems](docs/api.md): webhooks, jobs, health check, public files
- [Testing report](docs/testing-report.md): what was tested and how, speed and load results

## Checks at the end of phase D

- 170 automated tests pass: the 128 from phases A to C plus 42 new ones. They cover each provider's
  message checks (Stripe signatures and the five-minute replay window, PayPlus hashes, Tranzila's API
  signing, Cardcom and Grow results), what each adapter sends to its provider (against a recorded
  network, no real provider is called), amounts read as text, never-stored card numbers and tokens,
  TEST and LIVE keys never mixed, and the payment engine on a real database: pieces held while paying,
  a return from the payment page alone changing nothing, a confirmed payment marking the order paid
  once, duplicate webhooks, wrong amounts and currencies, events from the other mode, callbacks without
  the payment's secret key, declined payments and retries, partial and full refunds, expired orders
  releasing their pieces, a late payment reviving its order, and the database refusing "paid" without a
  captured payment.
- Type check, lint, formatting and production build pass.
- Checked in the browser in English, Arabic and Hebrew: the payment step with no provider set up (an
  honest notice, no Pay button); with two providers switched on using made-up local keys (radio cards,
  the test-mode notice, the installments note, "Pay ₪1,869"); the webhook address refusing a forged
  signature, a changed body, a replay older than five minutes and a live event on the test store, and
  answering a repeated event as a duplicate; an unpaid order's page (visible to its owner, "not found"
  for anyone else) and the account's order list; the expiry job releasing the order's pieces. No errors
  in the server log.
- **Not yet done against a real provider**: no sandbox payment has been made, because no test keys have
  been added yet. See "Payments" above.

## Checks at the end of phase E

- 207 automated tests pass: the 170 from phases A to D plus 37 new ones. They cover what each carrier
  adapter sends and reads (DHL Express, UPS and FedEx against recorded answers, no carrier is called):
  rates with the negotiated or account price, labels with customs lines, return labels paid by the
  store, voiding, tracking events and dates, FedEx push signatures, UPS push handling, and key checks
  per mode. On a real database with stand-in carriers: carrier prices shown in the bag's currency and
  charged as kept, no price when the carrier fails, has no keys, cannot be converted or a piece has no
  weight, quotes renewed before they lapse; no shipping for unpaid orders (also refused by the
  database); booking, labels, the order marked shipped and the customer emailed once; a carrier refusal
  leaving nothing behind; customs details required abroad; hand-booked parcels; tracking events stored
  once and in order, delivery marking the order delivered and emailing once; pushes stored once and
  only making the store ask the carrier; cancelling, returns, and the email's own link opening the order.
- Type check, lint, formatting and production build pass. The new database change applied to the local
  database.
- Checked in the browser in English, Arabic and Hebrew: checkout for Germany with no carrier keys offers
  only the store's own rate (no carrier price is invented); the carrier webhook addresses answer "not
  configured", "unknown carrier" and "too large" as they should; the tracking panel (shown with sample
  parcels in the brand guide) reads correctly in all three languages and directions. No errors in the
  server log.
- **Not yet done against a real carrier**: no DHL Express, UPS or FedEx sandbox call has been made,
  because no carrier keys have been added. UPS requests follow UPS's published API files; the DHL Express
  and FedEx field names are from their documentation as known, and must be confirmed in their sandboxes
  when keys are added. A full order page with a real parcel can only be seen after a real test payment.

## Checks at the end of phase F

- 248 automated tests pass: the 207 from phases A to E plus 41 new ones. They cover authenticator codes
  (the RFC 6238 test values, one use per code, backup codes once each), staff sign-in (invitations,
  wrong codes, five tries per waiting session, lockout after six failed passwords, a customer treated
  like a wrong password, two-hour idle end), roles (each built-in role only its permissions, always
  one person able to manage staff, the Owner role kept whole), a check that every admin action and page
  asks for a permission on the server, stock changes (added, taken away, counted, refused below zero or
  below pieces held for orders, a reason required, each change recorded), CSV files (quotes, line
  breaks, Arabic and Hebrew, formulas kept from running), the catalogue import (checking without
  saving, new pieces as drafts, nothing saved when any row is wrong, an unchanged file changing
  nothing, stock left alone for a role without stock rights), categories, orders (status steps, never
  "paid" by hand, search, cancelling unpaid and paid orders with their pieces put back and the money
  shown as owed, a sent order refused, hand-booked parcels marked forward only), the overview figures,
  customers (suspension with a reason signs them out, staff never listed, spending counts paid orders
  only), payment settings refusing a provider without keys, carrier prices never edited by hand, and the
  security alerts.
- Two older tests were corrected: a phase E tracking test depended on the calendar date, and a phase C
  test now gives the deployed-site settings the new AUTH_SECRET.
- Type check, lint, formatting and production build pass.
- Checked in the browser as the local test owner: overview, orders (list, filters, an order with its
  payments and notes), customers (segments, suspend and reopen), products, categories, inventory (add
  received pieces), the CSV export (a download marked so Excel reads Arabic and Hebrew; the text checked intact), payment settings
  (refusing to switch on without keys), shipping settings (a delivery price saved), other settings,
  staff (an invitation link shown once; access switched off), roles, and the security page. The shop
  itself still works in English and Arabic. No errors in the server log.
- **Not yet checked by hand**: the CSV import upload (the upload needs the owner's approval in the
  Claude app; the import is covered by the automated tests), and the screens of a paid order (refunds,
  parcels, order papers), because no test payment can be made before the providers' test keys are added.
  Those screens are covered by the automated tests with a stand-in provider.

## Checks at the end of phase H

- 375 automated tests pass in 25 files. The phase H tests cover: each message adapter against recorded
  answers (SMTP, Twilio, WhatsApp), delivery reports with their signatures, the outbox (one send per
  message, retries with waits, held messages outside production, consent checked again at sending),
  signed stop links, double opt-in, phone codes; discount codes (dates, limits, a minimum order, free
  delivery, sale pieces left out, a use returned when an order is never paid), flash sales started and
  ended, points earned, spent, returned and taken back on refunds, referrals once only; bag reminders
  (only with the box ticked, after the wait, once per bag, never for a bag older than a week); reviews
  (only for an arrived order, one per piece, back to waiting when changed); the sitemap, robots,
  structured data and verification codes; the consent cookie and the measuring settings; articles,
  questions, banners, contact messages and collections.
- Type check, lint and formatting pass. The new database changes applied to the local database.
- Checked in the browser on this computer: the consent banner (nothing recorded before an answer;
  statistics only gives page views, viewed piece, added to bag and checkout started once each, with no
  request to Google or Facebook, since this copy only writes to the console; "Cookie settings" reopens
  it; Hebrew right to left); questions and answers added in the panel and shown in English and Hebrew;
  the Contact page (errors shown and focused, the order number filled from the link, a message sent and
  found in the panel, marked answered); a guide with a cover photo (shown, with its language links and
  structured data, and listed in Hebrew); a homepage banner (a pasted full address turned into a shop
  path); a collection's order changed and put back; the customer's Messages page (a choice saved, kept
  after reloading, then undone). The test article, banner and questions were deleted afterwards.
- **Not yet done against the real services**: no email, text message or WhatsApp has been sent,
  because no accounts are connected; Google Analytics and the Meta Pixel have not received data, because
  they have no IDs and this copy never sends. The review form on an order could not be tried in the
  browser, because that needs an order that was really paid (covered by the automated tests).

## Checks at the end of phase I

- 416 automated tests pass in 29 files (`npm run check`, with type check and lint; formatting clean). The
  phase I tests cover: customers' two-step sign-in (each code once, backup codes, staff refused), the
  leaked-password check, account deletion (and nothing kept about an erased customer afterwards), the bot
  check's answers from Cloudflare, attempt limits, the error log (no query strings, emails blanked, 30
  days), security alerts and their daily emails to staff, the Cloudflare lock and visitor addresses, the
  health check, page-speed reporting only with consent, and the database logins: the shop's own login
  does its daily work but can't change tables, the audit log or the payment trail, and the backup login
  only reads. The whole suite also passed once run entirely as the shop's restricted login.
- Production build passes, and never opens the database while building.
- Lighthouse (phone settings) on six pages in three languages: performance, accessibility and best
  practices 100 everywhere; largest paint 0.9–1.1 s. Load test: 10 visitors at once for 20 s, 498
  pages, no errors. Details in [the testing report](docs/testing-report.md).
- Checked in the browser on this computer: two-step sign-in set up, used, and turned off (English and
  Hebrew); an account deleted and erased in the panel; the bot check with Cloudflare's public test keys
  (invisible pass, the visible box in Hebrew, a refused form); a deliberate server error recorded without
  its private query and raised as an alert; language links keeping the search; page-speed readings
  recorded only after statistics were allowed; the built shop at phone width in Hebrew. All test data
  was removed afterwards.
- `npm audit --omit=dev`: 0 known problems in what the shop ships.
- **Not yet done, because it needs the owner's accounts:** going online (host, database, domain,
  Cloudflare), the nightly backup and a restore practice, every provider's sandbox, a penetration test on
  staging.
- Added after the owner's OK to download Playwright: 23 automated browser tests (`npm run test:e2e`) in
  Chrome, 21 at desktop size and 2 at phone size, on a throwaway copy of the shop: a shopper from the
  home page to the payment step, the bag, search, the three languages and currencies, a customer account
  from sign-up to sign-in, a new staff member from the invitation to the admin panel with the
  authenticator app, security headers and closed addresses. All pass; any error in the browser fails a
  test. They also run in the automatic checks on GitHub.
