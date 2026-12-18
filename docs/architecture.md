# LUXÉRA architecture

LUXÉRA is one web application that serves the shop, the customer account area and the staff admin
panel, in Arabic, Hebrew and English, with prices in ILS, EUR, GBP and USD. This document says
how it is built and why, and what each later phase plugs into.

## Stack

| Layer          | Choice                                                      | Why                                                                                              |
| -------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Framework      | Next.js 16 (App Router), React 19, TypeScript (strict)      | Server rendering for SEO and speed; server actions keep secrets and business rules on the server |
| Styling        | Tailwind CSS 4 with design tokens in `src/app/globals.css`  | Logical properties (`ms-`, `pe-`, `start-`) make one layout work left-to-right and right-to-left |
| Database       | PostgreSQL through Drizzle ORM                              | Typed queries, SQL migrations kept in git, real constraints in the database                      |
| Local database | PGlite (Postgres compiled to WebAssembly) in `.data/pglite` | A developer needs no database server; the same migrations and SQL run locally and in production  |
| Validation     | Zod                                                         | Every input from a browser, a provider webhook or the environment is parsed before use           |
| Tests          | Vitest                                                      | Unit tests, and database tests on a fresh in-memory Postgres                                     |

No paid AI service is part of the build. Optional AI features in the brief stay off unless the owner
decides otherwise later.

## Folder layout

```
src/
  app/                  routes; every public page lives under [locale] (en, ar, he)
    [locale]/           layout (html lang/dir, fonts, header, footer), 404 and error screens, and pages:
                        home, shop, shop/[slug] (category), collections/[slug], product/[slug], search, brand,
                        account (sign-in, register, forgot, reset, confirm; signed in: overview, details,
                        addresses), bag, checkout, checkout/return/[paymentId], order/[number], dev/outbox
                        (local only)
    admin/              the staff panel (its own root layout, English, left to right, never indexed):
      (auth)/           sign-in, the authenticator step, invitations
      (panel)/          overview, orders, customers, products, categories, inventory, settings (payments,
                        shipping, other), staff, roles, security, your account
      (print)/          order summary and packing slip (A4, in the order's language)
      actions/          the panel's server actions, each behind a permission
      labels/, products-export/, tax-report/   carrier label, catalogue CSV and tax report CSV downloads
    media/[id]          photos uploaded in the panel, served with long caching
    api/                payments/[provider]/webhook and /return (provider callbacks),
                        shipping/[carrier]/webhook (tracking pushes), jobs/run (scheduler),
                        admin/media (photo upload)
    actions/            server actions: display currency, account, addresses, bag, checkout, payment
  components/
    brand/              wordmark, monogram, hallmark
    ui/                 buttons, fields, notices, prices, badges, rating, breadcrumbs, accordion, icons
    catalog/            product card and grid, listing with filters, product view (pictures and options),
                        swatches, wishlist toggle, sample artwork for the brand guide
    layout/             header with category bar, account and bag, phone menu, footer, language menu, currency form
    account/            sign-in, register, reset and address forms, password field, address lines
    bag/                quantity picker
    checkout/           contact, delivery address, delivery method and payment forms; return-page refresher
    order/              parcel tracking panel
    admin/              panel parts: navigation, forms with a confirm step, tables and pills, order
                        panels, product, variant, category, stock, import, staff and role forms, the
                        authenticator QR code, photo uploader, printable paper
  db/
    schema/             tables by area (geo, identity, catalog, commerce, payments, shipping, tax, engagement, system)
    seed/               reference data (currencies, markets, countries, categories, attributes, roles, providers off)
    connect.ts          Postgres pool in production, PGlite locally
  i18n/                 languages, Accept-Language negotiation, dictionaries (en is the reference; ar, he must match)
  lib/
    env.ts              server settings, checked at start-up
    catalog/            catalogue queries: categories, collections, listing (filters, sort, search), product page
    money/              currencies, price formatting and the shelf-price rules (integer minor units),
                        currencies switched on, the Bank of Israel rates feed
    tax/                the tax engine (pure), tax rules and business settings, tax for a bag
    invoicing/          tax documents: the Morning (Green Invoice) adapter, issuing and credit notes
    content/            the store's policy pages (terms, privacy, shipping, returns, cookies)
    geo/                countries, markets
    security/           Content-Security-Policy, attempt limits, tokens, request IP
    auth/               passwords, sessions, email links, safe return paths, staff permissions and roles
    account/            address book
    bag/                the bag: stock limits, prices, guest bag cookie, merging into an account
    checkout/           delivery countries and store prices, checkout progress saved on the bag
    orders/             placing an order from the bag, holding and releasing stock, who may see an order
    payments/           the payment engine, six provider adapters, provider keys and switches
    shipping/           the shipping engine (carrier prices, parcels, tracking), three carrier adapters,
                        carrier keys and switches, shipping emails
    mail/               account emails in three languages; the local outbox
    staff/              staff sign-in: authenticator codes (RFC 6238), encrypted secrets, sessions,
                        invitations, roles
    admin/              what the panel reads and changes: overview figures, products, categories, stock,
                        CSV import and export, orders, customers, settings, security log
    forms.ts, audit.ts  form state and value checks; customer events for the audit log
  proxy.ts              runs before every page: language redirect, nonce, CSP
drizzle/                SQL migrations (generated, plus hand-written triggers)
public/demo/            drawn pictures for the demo catalogue (generated by scripts/demo-art.ts)
scripts/                migrate, seed, demo catalogue and its drawings, payments (provider switches),
                        shipping (carriers, store address and box, booking, tracking), jobs, staff
                        (the first owner, lockouts)
tests/                  automated tests
docs/                   this documentation
```

## How a page request flows

1. **`src/proxy.ts`** receives every page request (not API, static files, images or `/admin`).
   - A path without a language (`/`, `/rings`) is redirected (307) to `/{language}/…`. The language
     comes from the `lux_locale` cookie, then the browser's `Accept-Language`, then English.
   - It creates a fresh random nonce and writes the Content-Security-Policy for this response.
   - It remembers the language the visitor is reading in the `lux_locale` cookie.
2. **`src/app/[locale]/layout.tsx`** sets `<html lang dir>` (`dir="rtl"` for Arabic and Hebrew), loads the
   fonts for that script, and renders the header (language menu, currency) and footer. Only `en`, `ar`
   and `he` exist; any other first segment is a 404.
3. Pages read text from the dictionary for the language, never from hard-coded strings.

Every page declares its alternates for search engines: `hreflang` links for the three languages plus
`x-default`, a canonical URL and Open Graph locale (`src/lib/seo.ts`).

## Languages

- Dictionaries: `src/i18n/dictionaries/{en,ar,he}.ts`. English is the reference type; TypeScript fails
  the build if Arabic or Hebrew misses a key. A test checks that every `{placeholder}` exists in all three.
- Arabic and Hebrew copy addresses the customer in the feminine form.
- Product and category content is stored per language in `*_translations` tables, so staff can edit it
  without a code change.
- Numbers use Western digits in all three languages (`ar-u-nu-latn`), which is how prices are read in
  Israel and abroad.

## Markets, currencies and money

- **Markets** group countries: `IL` (ILS, Hebrew), `EU` (EUR), `UK` (GBP), `INTL` (USD). Each country
  belongs to one market; all 250 countries are listed but none is open for shipping until staff opens it.
- **Money is stored as whole numbers of the smallest unit** (agorot, cents, pence), never as decimals.
- **Base currency is ILS.** Prices are set per currency on each variant (`variant_prices`), so a price in
  euros is a price the owner chose, not a live conversion. Exchange rates (`exchange_rates`, stored as
  "1 ILS = x") convert where no own price exists; every rate is a new row with its source and time, never
  edited. No rate is invented. Rates come from the panel (typed as banks quote them, "1 USD = 3.379 ILS",
  with a confirmation for a jump over 15%) or from the Bank of Israel's public representative rates
  (`src/lib/money/rates-feed.ts`): a "fetch now" button, or the background job at most every three hours
  when the owner switches that on. Adding a currency later is a row in `currencies` plus its code in
  `src/lib/money/currencies.ts`.
- **Currencies switched on** (`currencies.is_active`, the base always on) are the only ones the header
  offers and the display-currency cookie accepts; with a single currency the picker is hidden.
- **Display currency**: `lux_currency` cookie, else a guess from the visitor's country header on the host
  (Israel → ILS, UK → GBP, EU member → EUR, else USD), else ILS. Changing it is a server action.
- **Checkout currency** (phase C/D) is fixed on the order with its total in base currency, so reports
  add up whatever currency was paid.
- **The price on the shelf** (`src/lib/money/pricing.ts`) is, in order: the price the owner set in the
  shopper's currency; else the shekel price converted with the latest valid rate and that currency's
  rounding rule, marked "converted" on the product page; else the shekel price, with a note saying so.
  A sale counts only between its start and end dates.

## Catalogue (phase B)

- **Pages**: home, all pieces (`/shop`), a category (`/shop/{slug}`, including everything in its
  sub-categories), a collection (`/collections/{slug}`), search (`/search?q=`), a product
  (`/product/{slug}`). Only published, active products with a shekel price are shown.
- **Addresses per language**: categories, collections and products have a slug per language. A slug
  from another language still finds the page and redirects (308) to this language's slug, so switching
  language never leads to a 404. Every page lists all three languages in its `hreflang` links.
- **Filters and sorting live in the address** (`?metal=silver_925&color=gold&stock=1&sort=price-asc&page=2`),
  so a filtered page can be shared and the Back button works. Filters offered are only the metals,
  colours and stones present in the products in view. Unknown values are ignored. Filtered, sorted,
  later and search pages carry `noindex, follow` so search engines index one copy of each page.
- **Cards follow the filter**: with "silver" chosen, a card shows the silver picture and stamp and opens
  the silver variant.
- **Product options** are the attributes that differ between variants (metal, colour, size); a value
  shared by all variants is shown as a fact under Materials. Choosing an option swaps price, stock and
  pictures in place and writes `?variant={SKU}` into the address without a new history entry. Without
  JavaScript the options are a form that reloads the page.
- **Search** looks in title, subtitle, description and materials in the page language and English, and
  in product codes. `%` and `_` are treated as text, and the query is cut to 80 characters.
- **Demo catalogue**: `npm run db:seed:demo` adds 16 sample products with drawn pictures, tagged `demo`.
  It refuses to run unless `APP_ENV` is `local` or `test`, and while demo products exist every page
  shows a "Local preview" line. It also adds three sample delivery zones so checkout can be tried.

## Customers, bag and checkout (phase C)

- **Creating an account**: name, email and password, then a confirmation email. Its link opens a page
  with a "Confirm my email" button; opening the link alone changes nothing, so an email scanner cannot
  use it up. Confirming signs the customer in. Signing in is refused until the email is confirmed, with
  an offer to send the email again. Signing up with an email that already has an account looks the same
  on screen and sends that account a "you already have an account" email instead.
- **Passwords**: 8 to 128 characters; common passwords and ones containing the email name are refused;
  stored as a scrypt hash. Every password field has a "Show password" button.
- **Forgotten password**: the same answer whether or not the email has an account. The link lasts 30
  minutes and works once; it is only used up when the new password is accepted. A new password signs
  out every other device.
- **Sessions**: a random token in an `httpOnly`, `SameSite=Lax` cookie (`__Host-` name in production);
  the database keeps only its SHA-256, for 30 days. Signing in always starts a new session.
- **Attempt limits** (`rate_limits` table): sign-in 30 tries per IP and 8 failures per email in 15
  minutes, then "Too many attempts"; sign-up, resending, forgotten password and reset are limited per IP
  and per email; adding to the bag 120 times a minute per IP.
- **Back to where you were**: sign-in returns to `?next=` only when it is a page of this store in the
  same language; anything else goes to the account.
- **Account emails** are in the language chosen under "Your details", or the page language, and are
  sent after the page has answered, so timing does not reveal whether an account exists. On a developer
  machine they go to the local outbox (`/en/dev/outbox`); on a deployed site nothing is sent and the
  pages say so until an email provider is connected (phase H).
- **Signed-in area**: overview, details (name, phone stored as +972…, language for emails), password
  change (signs out other devices), "Sign out other devices", and up to 10 addresses with one default.
  Sign-in, sign-out, sign-up, email confirmation, password change and reset, lock-outs and "sign out
  other devices" are written to `audit_logs`.
- **The bag**: a visitor's bag is found by a random cookie (60 days; only its SHA-256 is stored). On
  sign-in it is merged into the customer's bag, so the bag follows the customer between devices. A
  quantity never goes above what is in stock minus what is reserved (and at most 20); when stock falls,
  the bag says the quantity was lowered or the piece sold out. Prices show in the visitor's currency
  when every piece has a price in it; otherwise the whole bag is in shekels, with a note.
- **Checkout** is one page in four steps: contact, delivery address (a saved address or a new one,
  which a customer can add to the address book), delivery method, payment. Finished steps show a summary
  with "Change". Progress is kept on the bag (`carts.checkout_email`, `shipping_address`,
  `shipping_method_id`). Stock is checked again on arrival; if the bag changed, the visitor is sent back
  to it.
- **Delivery prices are the store's own flat rates** (`shipping_methods` with a set price), labelled
  "Store's flat rate", with an optional free-delivery threshold. Only countries with an active zone can
  be chosen. A rate is priced in one currency; if the bag is shown in another, checkout offers to show
  prices in the rate's currency instead of converting delivery. Carrier-priced methods (phase E, below)
  sit beside them.
- **Payment** is the fourth step (phase D, below). Tax and import duties are shown once the address and
  delivery are known (phase G, below).
- Account, bag and checkout pages carry `noindex`.

## Data layer

See [database.md](database.md) for every table. The principles:

- Rules that protect money and stock live in the database as constraints, not only in code: stock never
  negative, reservations never above stock, sale price below price, refunds never above the captured
  amount, one record per provider webhook event.
- `audit_logs` and `payment_events` are append-only: a database trigger refuses any change or deletion.
- Jobs (sending messages, syncing tracking, expiring carts) run from a Postgres `jobs` table with
  `FOR UPDATE SKIP LOCKED`, so no extra queue service is needed to start.
- Local development uses PGlite and runs migrations automatically. A deployed site runs
  `npm run db:migrate` during release and requires `DATABASE_URL`.

## Integration adapters

Every external service sits behind an adapter with one interface per kind. The checkout and admin only
talk to the interface, so adding a provider never changes the checkout.

### Payments (phase D, done)

Every provider sits behind one interface (`src/lib/payments/types.ts`):

```ts
interface PaymentAdapter {
  code: "stripe" | "paypal" | "payplus" | "cardcom" | "tranzila" | "grow";
  start(
    input,
  ): Promise<{ kind: "redirect"; url } | { kind: "post"; url; fields }>; // hosted page
  lookup(payment, hint?): Promise<Verdict>; // ask the provider, server to server
  capture?(payment): Promise<Verdict>; // PayPal: capture after approval
  parseWebhook(request): Promise<WebhookOutcome>; // signature or callback key; never trusted alone
  acknowledge?(payment, verdict): Promise<void>; // Grow: approveTransaction
  cancel?(payment): Promise<void>; // Stripe: expire an unused session
  refund(payment, amountMinor, idempotencyKey): Promise<RefundResult>;
}
```

| Provider | Page                      | How a payment is proven                                                        | Refunds from here          |
| -------- | ------------------------- | ------------------------------------------------------------------------------ | -------------------------- |
| Stripe   | Checkout Session          | Signed webhook (HMAC, 5-minute window, `livemode` must match) or session query | Yes                        |
| PayPal   | Orders v2, then capture   | Webhook verified by PayPal's own API, or order query; this store captures      | Yes                        |
| PayPlus  | Payment page link         | Callback `hash` (HMAC of the body) or IPN query                                | Yes                        |
| Cardcom  | Low Profile page          | Unsigned webhook + secret callback key, then `GetLpResult` query               | With the API password      |
| Tranzila | DirectNG page (form post) | Unsigned notify + secret callback key, then the signed reports API             | No: back office            |
| Grow     | Payment process page      | Unsigned callback + secret callback key, then `getPaymentProcessInfo`          | Yes (once per transaction) |

**The flow.** Pressing Pay (`src/app/actions/payment.ts`) writes the order from the bag
(`src/lib/orders/core.ts`): lines, prices, address and delivery are copied, a random number like
`LX-7Q4K2M` is given, and the pieces are held in `inventory.reserved` for 45 minutes. The same bag
pressing Pay again reuses that order if nothing changed, or cancels it and lets its pieces go. Then a
payment attempt is opened (`src/lib/payments/core.ts`) with an idempotency key and a secret callback key
(only its hash is kept), earlier unfinished attempts are stopped, and the customer goes to the
provider's page.

**Only `settle()` changes a payment**, inside one transaction with the payment row locked. It accepts a
verdict only from a signed webhook or a server-to-server answer, checks our reference, the amount and
the currency against the payment (a mismatch is marked `amount_mismatch` and logged for review, never
paid), and is safe to run twice. A capture marks the order paid, turns the held pieces into a sale and
takes the bought pieces out of the bag. A second capture on a paid order, or a capture after the order
expired with its pieces gone, is recorded and flagged for a refund in `audit_logs`. The database adds
its own guard (migration 0003): an order cannot become paid without a captured payment of exactly its
total and currency.

**Webhooks** (`/api/payments/<provider>/webhook`): size and rate limited; the adapter checks the
signature (or the payment's callback key, compared by hash); the event is stored once in
`webhook_events` by `(provider, environment, event_id)`, so a retry or a replay is answered "duplicate"
and changes nothing; events for the other mode are ignored; then the verdict is settled. A failure
answers 500 so the provider sends it again.

**The return page** (`/<lang>/checkout/return/<payment>`) proves nothing by itself: it asks the provider
where the payment stands, refreshes itself every few seconds while unconfirmed, and shows the order
page only once the payment is confirmed. Tranzila posts its result to `/api/payments/tranzila/return`,
which looks the transaction up before sending the customer on.

**Jobs** (`POST /api/jobs/run` with `JOBS_SECRET`, or `npm run jobs`): payments still open after three
minutes are asked about again; orders past their 45 minutes are asked about once more, then expired and
their pieces released.

**Refunds** (`refundPayment`, for the admin screens of phase F): partial or full, never more than what is
left after earlier and pending refunds, with the order's payment status following.

**What is stored**: amounts, status, card brand and last four digits, installments, and a scrubbed
copy of each provider message (no card numbers, tokens, names, emails, phones or addresses). Never a
card number or CVV.

**Switching providers**: `payment_providers` holds, per provider and mode, whether it is on, its
currencies, the methods customers are told about (card only by default; wallets and Bit are added once
the account offers them) and the most installments. `npm run payments` changes these until the admin
screen (phase F).

### Shipping (phase E, done)

```ts
interface CarrierAdapter {
  readonly code: CarrierCode; // hfd | israel_post | dhl_express | ups | fedex
  readonly mode: "test" | "live";
  quote(input: QuoteInput): Promise<CarrierQuote[]>; // the carrier's own price and dates
  createShipment(input: ShipmentInput): Promise<CreatedShipment>; // tracking number, label, customs papers
  cancelShipment?(shipment): Promise<void>; // absent when the carrier has no void call (DHL Express)
  track(trackingNumber: string): Promise<TrackingResult>;
  subscribe?(trackingNumber: string, countryCode: string): Promise<void>; // UPS Track Alert
  parseWebhook?(request): TrackingNudge; // a push only names tracking numbers to look up
}
```

| Carrier     | How it is booked                                       | What the store does                                                     |
| ----------- | ------------------------------------------------------ | ----------------------------------------------------------------------- |
| HFD         | By hand in HFD's system (its API is private)           | Records the tracking number; links to HFD's site; store's own rates     |
| Israel Post | By hand in Israel Post's system (no API for shops)     | Records the tracking number; links to Israel Post's site; own rates     |
| DHL Express | MyDHL API (`express.api.dhl.com/mydhlapi[/test]`)      | Live prices, labels and customs invoice, tracking; cancel in store only |
| UPS         | OAuth; Rating, Shipping (v2409), Track v1, Track Alert | Live prices, labels, void, return labels, tracking, pushes              |
| FedEx       | OAuth; Rate, Ship, Track v1, Tracking webhook          | Live prices, labels, cancel, return labels, tracking, signed pushes     |

- **Prices.** A delivery method is either the store's own rate (`rate_source = manual`, labelled
  "Store's flat rate") or priced by a carrier (`rate_source = carrier`, with its carrier and service
  code). A carrier method is offered only when the carrier is switched on and has keys for
  `SHIPPING_MODE`, the store's sending address and usual box are set (`system_settings`
  `shipping.origin`, `shipping.box`), every piece in the bag has a weight, the carrier answers within
  8 seconds, and its price can be converted with the owner's exchange rates (rounded up). Otherwise
  the method is left out: no price or date is ever estimated. A carrier that failed is not asked again
  for two minutes, so it cannot slow every page.
- **Quotes are kept** in `shipping_quotes` for 30 minutes, keyed by the request (mode, carrier, origin,
  destination, parcel, value, currency), so the price shown is the price charged. A quote with less than
  5 minutes left is renewed. The order's `shipping_method` snapshot keeps the quote id, carrier, service
  and the carrier's dates. The Pay button sends the total the customer saw; if a price changed, the
  customer is asked to check the new total.
- **Booking** (`createShipment`): only paid orders (code and a database trigger). The order row is
  locked while the pieces not yet in a parcel are counted; a `pending` parcel is written first and
  removed if the carrier refuses, so a failure leaves nothing behind. International parcels need each
  piece's weight, HS code and country of origin (copied onto the order line when it was placed). The
  label (and customs invoice) is stored in `shipment_documents`. The order follows its parcels
  (`syncOrder`): processing when some pieces are sent, shipped when all are, delivered when every
  parcel has arrived; fulfilment unfulfilled, partially fulfilled, fulfilled, partially returned or
  returned.
- **Hand-booked parcels** (`recordShipment`) take a tracking number of 6 to 40 letters and digits, once
  per carrier.
- **Tracking.** The jobs ask the carrier about parcels on their way, each at most every two hours, 25 at
  a time. Events are stored once (unique on parcel, time and carrier code), out-of-order answers are
  sorted, and an arrival is not undone by a later stray scan. Pushes (`/api/shipping/{ups|fedex}/webhook`,
  256 KB limit, rate-limited per address) are stored once in `webhook_events` (id: hash of the body) and
  only make the store ask the carrier's tracking API, so a forged or replayed push changes nothing;
  FedEx pushes must also carry a valid HMAC-SHA256 signature made with the project's security token.
- **Cancelling and returns.** A parcel can be cancelled until the carrier has it; UPS and FedEx labels
  are voided with the carrier first. Return labels (UPS, FedEx) are paid by the store's account and
  sent from the customer to the store.
- **Emails.** "On its way" (with the tracking number and the carrier's link) and "Delivered" go to the
  outbox once per parcel and kind (dedupe key `shipment:{id}:{kind}`). Each carries its own link to the
  order, stored only as a hash in `order_access_links` (400 days), so earlier links keep working.
- **Not yet tried against the carriers' sandboxes**: UPS requests follow UPS's published OpenAPI files;
  DHL Express and FedEx field names follow their documentation as known and must be confirmed in their
  sandboxes once keys are added.

### Tax and customs (phase G, done)

**Tax rules.** `tax_rules` hold a rate per country or per market, per kind of goods, with a scheme
(VAT in the country, EU OSS, EU IOSS, UK low-value, zero-rated export, other), dates and whether
delivery is taxed. A rule is **created switched off**; it can be switched on only after a staff member
records that the rate was checked (with the accountant), under their name. Changing what a rule charges
switches it off and clears the check; a rule orders were taxed with keeps its rate and start (give it an
end date and add a new rule from the day the law changes) and cannot be deleted. **No rates are seeded**:
with no rule switched on, checkout charges no tax. The store never claims a rate is right.

**The engine** (`src/lib/tax/engine.ts`, pure, tested) picks for each line the switched-on rule valid
today (Israel time) for the delivery country, else for its market, the latest start first. Shelf prices
include tax or not per market (`markets.prices_include_tax`): inside the price the tax is only shown
("Includes VAT 18%: ₪64.05"); otherwise it is added before the total. Delivery is taxed at the main
piece's rule when that rule says so. Each line rounds half up. Low-value import schemes apply only within
their limit on the goods' value before tax (EU IOSS EUR 150, UK GBP 135, converted with the owner's
rates); above it, or with no rate to convert, nothing is collected and checkout says import tax may be
charged on arrival. The order keeps its tax, per line and per rule (`orders.tax_breakdown`), so a later
change of rule never changes a past order. Checkout recomputes everything on the server before the
order is placed and refuses a total that changed.

**Duties.** Store-priced delivery methods choose who pays import duties abroad (DAP, the customer on
delivery, or DDP, the store); carrier-priced methods are always DAP. Checkout's summary says which as
soon as delivery to another country is chosen; the order records it. No duty amounts are estimated:
no duty service is connected and the store does not guess.

**Tax documents.** Israeli tax invoices must come from registered invoicing software, so the store never
numbers its own. `src/lib/invoicing/` asks **Morning (Green Invoice)**: a tax invoice / receipt (320)
when an order's payment is confirmed, a receipt (400) for a VAT-exempt dealer, a credit invoice (330)
linked to the original after each refund. Domestic sales carry the VAT worked out at checkout; parcels
abroad are written as exports without VAT, naming any foreign tax collected. An Israeli order taken
without a VAT rule is refused rather than issued without VAT. Document language: Hebrew or English
(Morning has no Arabic; Arabic orders delivered in Israel get Hebrew). Test-mode payments go to
Morning's sandbox and email no one.

- Morning has no idempotency key, so each attempt is written first (`invoice_documents`, "issuing")
  and completed with the answer. A lost answer is kept as "check in Morning"; staff record what Morning
  shows (its number, or "not issued") before anything is sent again. Issued and failed records cannot
  be changed or deleted (database trigger); one live invoice per order and one credit note per refund
  (unique indexes).
- Issuing never holds up a payment or a refund: it runs after them, the background job issues what is
  still missing (orders paid since the switch was turned on), and staff can issue by hand on the order.
- The adapter is written from Morning's published OpenAPI file and **not yet tried against its sandbox**:
  it needs `MORNING_TEST_CLIENT_ID` / `_SECRET`. The switch in the panel refuses until they are set.

**Customs papers.** Each piece has its tariff number (HS code), country of origin and weight, copied to
the order line. Orders to another country print a commercial invoice in English: sender and receiver,
each piece with HS code, origin, weight and value, the declared value of the goods, the terms of
delivery and the business's tax numbers (IOSS or UK VAT number when that scheme was collected).

**Tax report.** Paid orders by month (Israel time), delivery country, tax scheme and currency, with the
tax inside and refunds beside them, for the current payment mode, on screen and as CSV. It is for the
accountant; the store files nothing.

### Store pages and translations (phase G, done)

- Policy pages (terms, privacy, shipping, returns, cookies) are written by the owner in the panel, in all
  three languages, as plain text (blank line = paragraph, `## ` heading, `- ` list): no HTML from the
  panel reaches the shop. A page appears at `/{locale}/policies/{kind}` and in the footer only when
  published in all three; until then it is a 404. Published terms add a line under the payment button.
  The store writes no legal text itself.
- Translation overview: pieces, categories, collections and pages that still lack Arabic or Hebrew text,
  linked to their editing page. The shop falls back to English where a text is missing.
- Error pages and every customer-facing message come from the dictionaries, so they exist in all three.

### Messages (phase H, done)

Full detail, the setup steps and the WhatsApp texts to submit to Meta: [messages.md](messages.md).

- Every message is written to the `notifications` outbox first (`src/lib/messages/outbox.ts`) and sent
  from there by `sendQueued` and the background job, with a unique dedupe key so a retry never sends
  twice. Account emails with a one-time link are sent at once instead (`src/lib/mail`), and the log
  keeps their words without the link. Failures are retried after 1, 5, 30 and 120 minutes, five tries in all.
- Three adapters (`src/lib/messages/transports.ts`): email over SMTP (any provider), SMS by Twilio and
  WhatsApp by Meta's Cloud API (approved templates only). Each reads its keys on the server; a channel
  without keys keeps its messages in the log, and the panel names the missing keys. Delivery reports
  arrive at `/api/messages/twilio` and `/api/messages/whatsapp`, both signature-checked.
- Templates in all three languages (`src/lib/messages/templates.ts`); a message goes out in the
  customer's language, right to left for Arabic and Hebrew.
- Consent (`src/lib/messages/consent.ts`): account and order messages need none; marketing is checked
  against recorded consent when it is sent, not only when queued. Newsletter sign-up is double opt-in.
  Stop links are HMAC-signed (`u:` an account, `s:` a newsletter address, `c:` one bag's reminder).
- Outside `APP_ENV=production` only `MESSAGES_TEST_RECIPIENTS` are really messaged.

### Marketing (phase H, done)

- **Discount codes**: percent, a fixed amount in one currency, or free delivery; for the whole shop,
  chosen categories or pieces, or chosen markets (sale pieces can be left out); dates, a minimum order,
  a total limit and a limit per customer. The discount is spread over the pieces so tax, tax documents
  and refunds see what was really paid (`src/lib/marketing/discounts.ts`). A use is taken when the order
  is placed and given back if the order is never paid.
- **Flash sales**: a percentage off chosen categories or pieces, in every currency, for a set window.
  Ending one early takes its sale prices off; a price staff changed by hand since is left as they set
  it.
- **Points and referrals** (off until switched on): points for each unit of the base currency paid for
  pieces, spent at checkout up to a share of the pieces; a referral link gives both customers points
  when the new customer's first order is paid. Every change is a `loyalty_entries` row with a unique key;
  refunds take earned points back and return spent ones.
- **Bag reminders** (`src/lib/marketing/bag-reminders.ts`): only when the customer ticked the box at
  checkout; one email per bag, after a delay the owner sets (1 to 72 hours), never for a bag that was
  paid or is older than 7 days. Its link opens the same bag on any device (signed), and its stop link
  stops that bag's reminder only.
- **Newsletter campaigns**: written per language, sent to subscribers who confirmed (and to customers
  who agreed), by email, SMS or an approved WhatsApp template; a test can be sent to yourself first.

### Reviews (phase H, done)

A customer reviews a piece from the order page once the order has arrived (delivered or completed),
one review per piece ordered; the access is the same as the order page's own. Reviews show only after
staff publish them, and go back to waiting when changed. The product page shows the average of
published reviews and the reviews themselves, each marked as a verified purchase; nothing is shown
until there is one. Rejecting needs a reason, kept for the team.

### Content (phase H, done)

- **About** is one of the store pages (`/about`), written in the panel.
- **Journal and guides** (`/journal`, `/guides`): articles with a cover photo and the store's plain text
  format; each shows in the languages it is written in, and its language links list only those.
- **Questions and answers** (`/faq`), grouped by topic, each answer opening in place.
- **Contact** (`/contact`): a form (limited per address and per email, with a hidden field robots fill
  in) whose messages reach the panel's Contact messages, answered from the store's mailbox. A signed-in
  customer's name and email are filled in; `?order=` fills the order number.
- **Homepage banners**: up to three, each a photo beside its headline, alternating sides, under the
  brand's opening; the link is always a page of the shop.
- **Collections**: hand-picked pieces in the owner's order, names and addresses in all three languages,
  dates, featured on the homepage.
- A page with nothing published (a section with no article, a language with no question) is a 404, so
  empty pages are never shown or indexed. The footer lists only what exists in that language.

### Search engines and sharing (phase H, done)

- `sitemap.xml` lists every public page once per language with its other languages beside it;
  `robots.txt` lists the private paths and, on any copy that is not production, asks engines to stay
  out entirely.
- Structured data (JSON-LD, escaped): Organization and WebSite on the home page, Product (offers per
  priced variant, rating only when there are published reviews) and BreadcrumbList on product and
  category pages, Article or BlogPosting on articles.
- Canonical addresses, hreflang links and Open Graph on every public page. Product pages have share
  links (WhatsApp, Facebook, Pinterest with a photo, email, copy).
- Content → Search and sharing: the Google Search Console and Bing verification codes (pasted as the
  whole tag or the code alone) and the store's social profiles.

### Measuring visits (phase H, done)

- Google Analytics 4 and the Meta Pixel load only after the visitor agrees, separately for statistics
  and advertising (`src/components/analytics`). The answer is kept 180 days in `lx_consent`; "Cookie
  settings" in the footer changes it, and taking consent back removes the tools' cookies.
- The security policy opens Google's and Meta's addresses only on a live copy and only for a tool whose
  ID is set; with no ID, nothing is asked and nothing loads.
- Events: page views, view_item, add_to_cart, begin_checkout (once per bag) and purchase (once per order,
  only within two days of payment). Nothing is sent while the address holds a private key: an order
  link's key is moved into a cookie and taken out of the address first.
- On a local or test copy the banner still appears, but events are only written to the browser console.
- In GA4, switch off "Page changes based on browser history events" under enhanced measurement (the
  store sends its own page views), and use a separate property for staging.
- Page speed as visitors feel it (phase I): Next.js's reporter passes Core Web Vitals (LCP, CLS, INP, FCP,
  TTFB) to GA4 as `web_vitals` events, with statistics consent only, never to the advertising tool.

## TEST and LIVE

- `PAYMENTS_MODE=test|live` and, separately, `SHIPPING_MODE=test|live`. Live mode is refused unless
  `APP_ENV=production`.
- Each provider has **separate** TEST and LIVE keys (`PAYPLUS_TEST_API_KEY` vs `PAYPLUS_LIVE_API_KEY`).
  Provider rows in the database exist once per environment, and every payment and webhook records the
  environment it ran in, so a test webhook can never settle a live order. Stripe keys must start with
  `sk_test_` or `sk_live_` to match the mode, and a Stripe event's `livemode` must match too.
- In test mode the payment step says so: "Test mode: use the provider's test cards. No real money is
  taken." An order paid in test mode says "Test order" on its page.
- Carriers work the same way: `DHL_EXPRESS_TEST_*` vs `DHL_EXPRESS_LIVE_*`, one switch per mode, and
  every quote and parcel records its mode; the tracking job and pushes only touch parcels of the
  server's mode.
- Staging uses test keys and its own database.

## Security baseline

- **Headers**: strict Content-Security-Policy with a per-request nonce (scripts only from this site,
  `strict-dynamic`), `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `nosniff`, strict referrer policy,
  cross-origin opener/resource policies, a Permissions-Policy that only allows payment on this site, and
  HSTS in production.
- **Secrets** are read on the server only (`src/lib/env.ts` is `server-only`; no `NEXT_PUBLIC_` secrets).
  The server refuses to start with a missing or malformed setting.
- **Staff access** (phase F, done): see [Admin panel](#admin-panel-phase-f) below.
- **Customers** (phases C and I, done): scrypt password hashing, sessions in the database (revocable),
  attempt limits per IP and per account, email verification, enumeration-safe sign-up and reset, new
  passwords checked against known leaks, optional two-step sign-in (authenticator app and backup codes),
  account deletion (anonymised, orders kept for tax).
- **Bots** (phase I): Cloudflare Turnstile on the store's public forms, when its keys are set; fails open
  if Cloudflare can't be reached, so the attempt limits remain the floor.
- **Origin lock** (phase I): with `ORIGIN_SECRET`, pages refuse requests that didn't come through
  Cloudflare, and visitor addresses are trusted only from Cloudflare (`src/lib/security/origin.ts`).
- **Database logins** (phase I): the running shop uses a login that can't change tables or rewrite the
  audit log and payment trail; only migrations use the owner (`scripts/app-role.sql`).
- **Watching** (phase I): server errors are recorded (`server_errors`, via `src/instrumentation.ts`) and
  shown on the Security page with the store's alerts; red alerts are emailed to staff once a day.
- **Inputs**: Zod on every server action and API route; no `dangerouslySetInnerHTML` (lint rule).
- The target is OWASP ASVS 5.0 level 2: the check-list, layer by layer, is in `docs/security.md`.

## Admin panel (phase F)

The panel lives at `/admin` in the same application, with its own root layout (English, left to right,
`noindex`). Its pages are rendered on the server for each request; nothing in it is cached or public.

**Who gets in.** Staff are invited (the first owner with `npm run staff -- invite`, everyone else from
the Staff page): the invitation is a one-time link, kept only as a hash, valid 72 hours. Signing in
takes a password (at least 12 characters) and then a six-digit code from an authenticator app (TOTP,
RFC 6238, 30-second steps, one step either side, each code usable once). Setting up the app is part of
accepting the invitation; ten one-time backup codes are shown once. The app's secret is stored
encrypted (AES-256-GCM, key derived from `AUTH_SECRET`). A staff session is a random token in its
own `HttpOnly`, `SameSite=Strict` cookie (on the deployed site a `__Host-` cookie, so `Secure` and
tied to this site), kept in the database only as a hash; it ends after 12 hours, or 2 hours unused, and when the person is switched off. Five wrong codes end the
waiting sign-in; six failed passwords lock the email for a while, and failures are limited per address
too. Every attempt is written to the sign-in history. A customer account can never open the panel.

**What each person can do.** 23 permission codes (`src/lib/auth/permissions.ts`), bundled into roles.
Seven roles are built in; owners can add their own. Every server action goes through `guarded()`
(`src/lib/admin/guard.ts`), which checks the permission on the server before anything runs; pages check
it again before showing anything; the downloads (labels, the catalogue CSV, photo upload) check the
session and permission themselves. The panel always keeps at least one active person who can manage
staff. `tests/admin.test.ts` checks that every action and page asks for a permission.

**What is recorded.** Every change made in the panel is written to `audit_logs` with who, when, from
where, and the values before and after. The database refuses to change an entry. The Security page
shows the log, the sign-in history and alerts (failed sign-ins, lockouts, staff without an
authenticator, a single staff manager).

**Money and stock.** The panel never marks an order paid: only a payment the provider confirms does
(the database refuses otherwise). "Ask the provider" re-reads open payments from the provider. Refunds
go through the payment engine and the provider; those a provider can only do in its back office are
recorded as waiting until staff confirm them. Cancelling an unpaid order releases its held pieces;
cancelling a paid order that has not left puts its pieces back on hand and lists it under "Money to
give back" until it is refunded. Every stock change is a movement with a reason; stock never goes below
zero or below the pieces held for unpaid orders.

**Catalogue files.** Export gives one row per variant (prices in each currency, stock, options as
`code=value`) as CSV with a byte-order mark for Excel; text that a spreadsheet would run as a formula is
written with a leading apostrophe. Import is checked first and saved in one transaction: any problem
in any row saves nothing; new pieces arrive as drafts; rows that change nothing are left alone; costs
and stock are only imported for roles allowed to change them.

**Papers.** The order summary and packing slip print on A4 in the order's language and direction. The
summary is not a tax invoice: tax documents come from Morning (above). Orders abroad also print a
customs commercial invoice.

**Phase G screens.** Settings: Tax (rules, the business, tax documents, shelf prices per market, parcels
abroad; the report) and Currencies (on/off, rounding, rates). Content: Store pages and Translations.
The order page lists the order's tax documents.

**Phase H screens.** Contact messages and Reviews (under Orders and Customers); Message log; Marketing:
Homepage banners, Campaigns, Newsletter list, Discount codes, Flash sales, Points and referrals,
Unfinished bags; Content: Collections, Journal and guides, Questions and answers, Search and sharing;
Settings → Messages (channels, missing keys, test sends). The overview lists new contact messages and
reviews waiting.

## Phases

| Phase | Scope                                                   | Status                                            |
| ----- | ------------------------------------------------------- | ------------------------------------------------- |
| A     | Architecture, design system, database and project setup | **Done**                                          |
| B     | Homepage, product catalog, categories and product pages | **Done**                                          |
| C     | Accounts, sign-in, cart and checkout                    | **Done**                                          |
| D     | Payment providers and webhook verification              | **Done**; sandbox runs need the owner's keys      |
| E     | Shipping carriers and tracking                          | **Done**; sandbox runs need carrier keys          |
| F     | Admin dashboard and inventory                           | **Done**                                          |
| G     | Tax, exchange rates, translation management             | **Done**; tax documents need Morning's keys       |
| H     | Notifications, marketing, SEO and analytics             | **Done**; sending needs the owner's accounts      |
| I     | Security and performance testing, deployment            | **Done**; going online needs the owner's accounts |

After each phase: run the tests, fix what fails, check it in the browser, update these documents.
