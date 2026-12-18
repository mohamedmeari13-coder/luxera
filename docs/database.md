# LUXÉRA database

PostgreSQL, 69 tables, defined in TypeScript in `src/db/schema/` and turned into SQL migrations in
`drizzle/`. Never edit a migration that has run anywhere; add a new one with `npm run db:generate`.

## Conventions

- **IDs** are random UUIDs, so order and customer numbers cannot be guessed. Orders also get a short,
  unique human number for emails and phone calls.
- **Money** is an integer in the smallest unit (agorot, cents, pence) with its currency code beside it.
  Orders also store the total in the base currency (ILS) for reporting.
- **Times** are `timestamptz` (stored in UTC, shown in the visitor's time zone).
- **Statuses** are text with a database check listing the allowed values, so a typo cannot create a
  new status.
- **Labels** that staff edit and that need all three languages (attribute names, provider names, zone
  names) are JSON `{ "en": "…", "ar": "…", "he": "…" }`; long content (product and category text) has its
  own `*_translations` table with one row per language.
- **Deleting**: products, categories and customers are archived or anonymised, not deleted, because
  orders refer to them. Orders keep a copy of the address, product names and prices as they were at the
  moment of purchase.

## Tables by area

**Geography and money** (`geo.ts`): `currencies` (code, minor units, rounding, active, base),
`markets` (IL, EU, UK, INTL with default currency and language), `countries` (all 250, market, EU member,
shipping on/off), `exchange_rates` (rate, source, date; never invented).

**People and access** (`identity.ts`): `users`, `user_sessions`, `user_accounts`, `verifications`,
`two_factors` (shaped for the Better Auth library), `customer_profiles` (phone in international format,
birthday, language), `addresses` (one default shipping and one default billing per customer),
`admin_users`, `roles`, `permissions`, `role_permissions`, `admin_user_roles`, `admin_login_history`.
Since migration 0005: `admin_sessions` (staff sessions, kept as a hash of the token, with an idle and an
absolute end), `customer_notes` (staff notes on a customer), and `two_factors` records when the
authenticator was confirmed and the last code step used (so a code works once); its secret is stored
encrypted.

**Catalogue** (`catalog.ts`): `products` (style-level: SKU, status, brand, HS code, country of origin,
weight, tax class), `product_translations` (name, description, materials, care, SEO per language),
`product_variants` (SKU, barcode, weight, default), `variant_prices` (price, sale price, cost per
currency), `attributes` and `attribute_values` (metal, colour, stone, ring size, chain length; swatch
colour and hallmark), `product_attribute_values`, `variant_attribute_values`, `categories` and
`category_translations` (tree), `product_categories`, `product_images` (images and videos with alt text
per language), `tags`, `product_tags`, `collections`, `collection_translations`, `collection_products`,
`product_relations` (cross-sell, upsell, complete the look), `inventory` (on hand, reserved, low-stock
threshold), `inventory_movements` (every change with its reason).

**Shopping** (`commerce.ts`): `carts` (a visitor's bag by cookie hash or a customer's by account; also
keeps checkout progress: email, delivery address and delivery method, added in migration 0002),
`cart_items` (1–20 of an item), `wishlists`, `wishlist_items`,
`orders` (status, payment status, fulfilment status, all amounts, address and shipping snapshots,
incoterm DAP or DDP; since migration 0003 also the bag it came from, the hash of its link secret, and
a base-currency total that stays empty when no exchange rate is set; since migration 0004 when it was
shipped and delivered; since 0005 `order_notes`, staff notes on an order), `order_items` (each keeps the piece's weight, customs code and country of origin
as they were when ordered), `order_access_links` (since 0004: further links to an order, sent in
shipping emails, kept only as hashes with an expiry), `coupons`, `coupon_redemptions`, `promotions`.

Order status: `pending_payment` → `paid` → `processing` → `ready_to_ship` → `shipped` → `delivered` →
`completed`; or `cancelled`, `payment_failed`, `expired`.

**Payments** (`payments.ts`): `payment_providers` (one row per provider per TEST/LIVE environment; no keys
are stored here, keys stay in the server settings), `payments` (one per attempt, unique idempotency key,
unique provider reference; since migration 0003 the hash of its secret callback key and a scrubbed
`provider_data` such as the provider's transaction id), `webhook_events` (scrubbed provider messages,
unique per provider, environment and event id), `payment_events` (append-only trail of every status
change and its source), `refunds`. `payment_providers.settings` holds the most installments.

**Shipping** (`shipping.ts`): `shipping_carriers` (HFD, Israel Post, DHL Express, UPS, FedEx per
environment; whether each is switched on and what it can do), `shipping_zones`, `shipping_zone_countries`,
`shipping_methods` (either a price the owner set or priced by a carrier, with the carrier's service
code; the database refuses a store-priced method without a price), `shipping_quotes` (since 0004: a
carrier's price for one parcel and address, in the carrier's currency and converted, with the rate used
and the carrier's dates; kept 30 minutes), `shipments` (one per parcel, outbound or return, with how it
was booked (API or by hand), its mode, tracking number unique per carrier, the carrier's estimate, and
when it was shipped, delivered, cancelled and last tracked), `shipment_items` (which pieces are in it),
`shipment_events` (tracking history, one row per carrier event), `shipment_documents` (since 0004: the
label and customs invoice as the carrier sent them, PDF, GIF, PNG or ZPL).

**Photos** (`catalog.ts`, since 0005): `media_files` (photos uploaded in the admin panel, resized and
re-encoded on the server, with their SHA-256; served at `/media/<id>`).

**Tax** (`tax.ts`): `tax_rules` (a country or a market, kind of goods, scheme, rate in basis points,
dates, whether delivery is taxed; inactive when created, with who checked it and when; no rates are
seeded). Since 0006: `invoice_documents` (each request for a tax document from the invoicing service:
order, refund for a credit note, mode, status issuing / issued / failed / unknown, the service's id,
number and links, language, amount and tax). Whether prices include tax is per market
(`markets.prices_include_tax`); the business details, the tax documents switch and the rates feed
switch are in `system_settings` (`tax.business`, `tax.invoicing`, `rates.feed`), never secrets.

**Content** (`content.ts`, since 0006): `store_pages` (the policy pages, and since 0009 the About page,
per kind and language: title, plain-text body, when published; title up to 120 characters, body up to
60,000). Since 0009: `articles` and `article_translations` (the journal and the guides: one Latin
address per article, a cover photo, published or not, and text per language, so an article can exist
in fewer than three), `faq_items` and `faq_translations` (questions by topic, in the panel's order),
`banners` and `banner_translations` (homepage banners: a stored photo, a link inside the shop, on/off,
dates, and the headline, line, button and photo description per language), `contact_messages`
(messages from the Contact page: who, about what, which order number, the language, and whether the
team has answered or closed it).

**Customers and messages** (`engagement.ts`): `reviews` (moderated before they show; linked to the purchased item,
one review per item),
`notifications` (outbox of emails, SMS and WhatsApp with a dedupe key; on a developer machine account
emails are stored here with provider `local-outbox` and shown at `/en/dev/outbox`), `notification_preferences`
(marketing only with recorded consent), `newsletter_subscriptions` (double opt-in), `returns`,
`return_items`. Since 0007: `marketing_campaigns` (a newsletter campaign: channel, audience, text per
language, draft → sending → sent), `phone_codes` (codes that confirm a phone number, kept as hashes),
`notifications.campaign_id`, `newsletter_subscriptions.requested_at` (when the confirmation was last
asked for), and `updates_channel` on bags and orders (order updates by text message or WhatsApp, chosen
at checkout). Since 0008: `loyalty_entries` (the points ledger: earned, spent, given back, reversed on
refund, referral rewards and staff corrections, each with a unique dedupe key so nothing is counted
twice), `carts.points_to_use`, and on orders the delivery discount and the points used with their
value. Reviews (since the start) are tied to the purchased order line, one per line, and go back to
"waiting" whenever the customer changes them. Bag reminders use `carts.recovery_email` and
`carts.recovery_email_sent_at` (set once, never cleared: one reminder per bag).

**System** (`system.ts`): `audit_logs` (who did what, before and after; append-only), `system_settings`,
`jobs` (background work queue), `rate_limits`, `server_errors` (server faults for the Security page: no
query strings, emails blanked, kept 30 days; migration `0010_monitoring`).

## Rules the database enforces

These hold even if application code has a bug. Each one has an automated test in
`tests/database.test.ts`.

| Rule                                                                          | Where                                                                    |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Stock is never negative; reserved stock never exceeds stock                   | `inventory`                                                              |
| A sale price is below the price                                               | `variant_prices`                                                         |
| Prices exist only in currencies the store has                                 | `variant_prices` → `currencies`                                          |
| A provider event is recorded once (webhook replay protection)                 | `webhook_events` unique key                                              |
| A payment attempt cannot be created twice (idempotency)                       | `payments` unique key                                                    |
| Refunds never exceed the captured amount                                      | `payments` check                                                         |
| An order is paid only with a captured payment of its exact total, currency    | trigger in `0003_payments.sql` (tested in `tests/payments.test.ts`)      |
| The payment trail cannot be edited or deleted; audit entries cannot be edited | triggers in `0001_audit_log_append_only.sql`                             |
| Coupons: percent up to 100%, codes in capitals, the value matches the kind    | `coupons` checks                                                         |
| A store-priced shipping method has a price                                    | `shipping_methods` check                                                 |
| Only a paid order can be shipped (returns excepted)                           | trigger in `0004_shipping.sql` (tested in `tests/shipping.test.ts`)      |
| A tracking number belongs to one parcel per carrier                           | `shipments` unique key                                                   |
| A carrier event is recorded once per parcel                                   | `shipment_events` unique key                                             |
| Emails stored in lower case; phone numbers in international format (+972…)    | `users`, `customer_profiles`                                             |
| Languages limited to en, ar, he                                               | every `locale` column                                                    |
| One default shipping address per customer                                     | partial unique index on `addresses`                                      |
| One live tax invoice per order, one credit note per refund                    | partial unique indexes on `invoice_documents`                            |
| An issued (or failed) tax document record cannot be changed or deleted        | trigger in `0006_tax_invoices_pages.sql` (tested in `tests/tax.test.ts`) |
| A credit note always names its refund; an issued document has its number      | `invoice_documents` checks                                               |
| Points are never zero per entry, and each entry is recorded once              | `loyalty_entries` check and unique dedupe key                            |
| A phone code belongs to a number in international format                      | `phone_codes` check                                                      |
| An article's address is Latin, lower case, and used once                      | `articles` check and unique index                                        |
| A banner links only to a path inside the shop; its end comes after its start  | `banners` checks                                                         |
| A deleted photo cannot leave a banner without one                             | `banners.media_id` → `media_files` (restrict)                            |

## Reference data

`npm run db:seed` fills in, and can be run again safely (it changes nothing the second time):

- currencies ILS (base), EUR, GBP, USD; markets IL, EU, UK, INTL; all 250 countries, shipping closed;
- the category tree (Jewellery with Necklaces, Earrings, Rings and Bracelets; Watches; Bags; Hair
  accessories; Accessories; Gift sets) named in English, Arabic and Hebrew;
- attributes (metal, colour, stone, ring size, chain length) with swatches and hallmarks;
- 23 staff permissions and 7 roles (Owner, Store manager, Catalog, Orders and shipping, Customer care,
  Content and marketing, Finance);
- the six payment providers and five carriers, each in TEST and LIVE, **all switched off**.

It does not create tax rates, shipping prices, exchange rates, products or staff accounts. Those are the
owner's decisions.

`npm run db:seed:demo` adds, on a developer or test machine only, 16 sample products tagged `demo`
(with translations in all three languages, variants, prices in the four currencies, stock, HS codes and
drawn pictures), two collections (The pearl edit, Everyday gold) and "complete the look" links. It is
matched by product code, so running it again adds nothing. It refuses to run when `APP_ENV` is not
`local` or `test`.

It also adds three sample delivery zones, all priced by the store and opened for delivery:

| Zone           | Countries                                  | Standard                         | Express       |
| -------------- | ------------------------------------------ | -------------------------------- | ------------- |
| Israel         | IL                                         | ₪29.90, free over ₪400, 2–4 days | ₪49, 1–2 days |
| Europe         | AT, BE, DE, ES, FR, GR, IE, IT, LU, NL, PT | €15, free over €250, 5–9 days    |               |
| United Kingdom | GB                                         | £12, 4–8 days                    |               |

These are sample prices for trying checkout, not the store's real rates; the owner sets those.

## Running it

| Where                | Database                                                         | Migrations                          |
| -------------------- | ---------------------------------------------------------------- | ----------------------------------- |
| Developer machine    | PGlite in `.data/pglite` (created on first run, never committed) | applied automatically               |
| Tests                | PGlite in memory, fresh for each test file                       | applied by the test                 |
| Staging / production | Postgres from `DATABASE_URL` (pooled connection)                 | `npm run db:migrate` during release |

The application connects with a role that can read and write rows but not change the schema; migrations
run with a separate owner role. (Set up in phase I with the hosting choice.)

The local database opens in one process at a time: stop the development server before `npm run build`
or a script. If the server was killed rather than stopped and a build then fails with "PGlite failed
to initialize", run any script once (for example `npm run payments`) so the database is closed
cleanly, then build again.

## Personal data and retention

- Card numbers and CVV are never stored. Payment rows keep only the provider's reference, card brand and
  last four digits when the provider returns them.
- A customer can ask for deletion: the account is marked, then anonymised (name, email, phone, addresses
  removed) while orders are kept for the period the tax authority requires, without personal details
  beyond what the invoice needs.
- Because audit entries cannot be changed, a person who appears in the audit log cannot be deleted
  (the database would have to blank their id in those entries, and refuses). Deleting an account must
  therefore anonymise the `users` row, as described above, not delete it.
- Abandoned carts are removed after 90 days, sign-in sessions (customers' and staff's) when they expire, rate-limit rows after a
  day, raw webhook bodies after 12 months. (Clean-up jobs are added with the features that create the
  data.)

## Logins and rights

A deployed shop uses three database logins (`docs/deployment.md`):

| Login           | Used by                                              | Rights                                                                                                                                                                           |
| --------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| owner           | `npm run db:migrate` only (`DATABASE_MIGRATION_URL`) | everything                                                                                                                                                                       |
| `luxera_app`    | the running shop and its commands (`DATABASE_URL`)   | read and change rows; never create, alter or drop tables; never change or remove audit entries or the payment trail; no access to the migration history (`scripts/app-role.sql`) |
| `luxera_backup` | the nightly backup copy                              | read only, migration history included (`scripts/backup-role.sql`)                                                                                                                |

`tests/database-roles.test.ts` applies both files to a fresh database and checks each right, and the
whole test suite was run once under `luxera_app` with nothing failing for lack of rights. Because the
shop can't alter tables, it also can't switch off the triggers that guard the audit log and payment
trail. Audit entries past their retention period are therefore removed with the owner login.

## Backup and recovery

Point-in-time restore at the provider, plus a nightly encrypted copy at GitHub
(`.github/workflows/backup.yml`); how to set them up, restore and practise is in
`docs/backup-and-recovery.md`. Product photos are stored in the database (`media_files`, WebP, at most
2400 px), so they are part of every backup.
