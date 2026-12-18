# Addresses for other systems (API)

The shop has no general public API: shoppers and staff use its pages, and the pages' forms run as
server actions (same-site requests only, not meant to be called from elsewhere). The addresses below are
the ones other systems call: payment providers, carriers, message services, the host's scheduler and
health check, mail programs and search engines.

Every answer is `Cache-Control: no-store` unless said otherwise, and says as little as possible: callers
learn whether their call was accepted, never why or what the shop knows.

## For the host

### `GET /api/health`

Whether the shop can serve pages. Open to anyone; not cached.

| Answer                         | Meaning                                       |
| ------------------------------ | --------------------------------------------- |
| `200 {"status":"ok"}`          | The database answered within 3 seconds.       |
| `503 {"status":"unavailable"}` | It didn't (down, misconfigured, or too slow). |

Use it for the host's health check and the uptime monitor.

### `POST /api/jobs/run`

Runs the background jobs once (payments re-check, unpaid-order expiry, parcel tracking, tax documents,
exchange rates, bag reminders, loyalty points, security alerts, clean-ups, then the message outbox).
Call it every 5 minutes.

```
POST /api/jobs/run
Authorization: Bearer <JOBS_SECRET>
```

| Answer     | Meaning                                                                                        |
| ---------- | ---------------------------------------------------------------------------------------------- |
| `200` JSON | Counts of what each job did, e.g. `{"checked":0,"expired":0,"tracking":{…},"messages":{…},…}`. |
| `401`      | Wrong or missing secret (compared in constant time).                                           |
| `404`      | `JOBS_SECRET` isn't set: the address is closed.                                                |

`npm run jobs` does the same from a terminal.

## For payment providers

### `POST /api/payments/{provider}/webhook`

`{provider}` is `stripe`, `paypal`, `payplus`, `cardcom`, `tranzila` or `grow`. Register this address in
each provider's dashboard (`docs/architecture.md`, Payments, says which events). Each message is
verified before anything happens: the provider's signature, or the payment's secret callback key plus a
server-to-server look-up at the provider. It is stored once by its event id (repeats are accepted and
ignored), and only then applied. An order becomes paid only this way, or by the jobs' look-up, never by
a customer's browser coming back. Limited per sending address. Answers carry no details.

### `GET` or `POST /api/payments/{provider}/return`

The customer's way back from a payment page that posts its result (Tranzila). The posted fields only
say which transaction to ask the provider about; the shop asks the provider directly, then sends the
customer to their order page.

## For carriers

### `POST /api/shipping/{carrier}/webhook`

`{carrier}` is `ups` or `fedex`. Tracking pushes. FedEx pushes are signed and checked; UPS pushes can't
be, so for both, a push only makes the shop ask the carrier's own tracking API about a parcel it already
knows. Stored once each; limited per sending address.

## For message services

### `POST /api/messages/twilio`

Twilio's delivery reports for text messages, signed with the account's auth token (`X-Twilio-Signature`);
unsigned or mis-signed reports are refused. Twilio sends them by itself once the shop's address is https.

### `GET` and `POST /api/messages/whatsapp`

Meta's WhatsApp reports. `GET`: Meta's check when the address is registered (it must repeat
`WHATSAPP_VERIFY_TOKEN`). `POST`: reports signed with the app secret (`X-Hub-Signature-256`); without
`WHATSAPP_APP_SECRET` every report is refused.

### `POST /api/messages/unsubscribe` (and `GET`)

One-click unsubscribe (RFC 8058) from the `List-Unsubscribe` header of marketing emails. The link is
signed, so nobody can unsubscribe someone else. `GET` (a person opening the link) shows a page that asks
first, since link checkers open links too.

## Public files

| Address            | What                                                                                   | Caching                                       |
| ------------------ | -------------------------------------------------------------------------------------- | --------------------------------------------- |
| `GET /media/{id}`  | An uploaded photo (WebP), served with `Content-Security-Policy: sandbox` and an `ETag` | a year, immutable (a new photo gets a new id) |
| `GET /robots.txt`  | Search engines: invited on production only                                             | not cached                                    |
| `GET /sitemap.xml` | Every public page in every language, with language alternates                          | not cached                                    |
| `/_next/static/*`  | The shop's scripts, styles and fonts                                                   | a year, immutable                             |

## For staff only

These need a signed-in staff member with the right permission (the staff cookie is `SameSite=Strict`):

| Address                      | What                                                        | Permission                          |
| ---------------------------- | ----------------------------------------------------------- | ----------------------------------- |
| `POST /api/admin/media`      | Photo upload from the panel; resized and re-encoded to WebP | edit products, marketing or content |
| `GET /admin/products-export` | The catalogue as CSV                                        | see products                        |
| `GET /admin/tax-report`      | The tax report as CSV                                       | tax settings                        |
| `GET /admin/labels/{id}`     | A carrier's label or customs paper                          | see orders                          |

## Locked to Cloudflare

With `ORIGIN_SECRET` set (`docs/deployment.md`), pages answer `403` unless Cloudflare's secret header is
present. The addresses on this page under `/api/` and `/media/` stay reachable, since each checks its
caller itself, but the attempt limits count any request without the header as one shared address.
