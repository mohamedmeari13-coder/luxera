# Messages

How the store talks to customers by email, text message (SMS) and WhatsApp, and what has to be set up
before it really sends anything.

## What is sent, and when

| Message                         | Email | SMS | WhatsApp | Kind      | Sent when                                                                |
| ------------------------------- | ----- | --- | -------- | --------- | ------------------------------------------------------------------------ |
| Confirm email address           | yes   |     |          | Account   | An account is created, or the customer asks again                        |
| Account already exists          | yes   |     |          | Account   | Someone signs up with an address that already has an account             |
| New password link               | yes   |     |          | Account   | "Forgot your password?"                                                  |
| Welcome                         | yes   |     |          | Account   | The email address is confirmed                                           |
| Order and payment confirmed     | yes   | yes | yes      | Order     | The payment provider confirms the payment (never on a return page alone) |
| Order shipped                   | yes   | yes | yes      | Order     | A parcel is booked or its tracking number recorded                       |
| Order delivered                 | yes   | yes | yes      | Order     | The carrier reports delivery                                             |
| Refund sent                     | yes   |     |          | Order     | A refund is made                                                         |
| Phone confirmation code         |       | yes |          | Account   | The customer confirms a phone number                                     |
| Confirm newsletter subscription | yes   |     |          | Account   | Someone signs up for the newsletter (double opt-in)                      |
| Bag reminder                    | yes   |     |          | Marketing | A bag left with its pieces, when the customer ticked the box at checkout |
| Campaign                        | yes   | yes | yes      | Marketing | Staff send a newsletter campaign from the panel                          |

Order emails always go to the order's email address. Text and WhatsApp updates for an order go only
when the customer chose them at checkout, to the phone number of its delivery address.

Every message exists in English, Arabic and Hebrew and goes out in the customer's language (Arabic and
Hebrew emails are right to left).

## Consent

- Account and order messages need no marketing consent: they are part of the service.
- Marketing (campaigns, bag reminders) goes only to people who agreed, and consent is checked again at
  the moment of sending, not only when the message was queued. Each consent is stored with its time and
  where it was given.
- Newsletter sign-up is double opt-in: nothing marketing is sent until the link in the confirmation
  email is pressed.
- Text-message and WhatsApp marketing need a confirmed phone number (a code by SMS).
- Every marketing message carries a one-click stop link (signed, so nobody can stop someone else's
  messages). A bag reminder's link stops that bag's reminder only.
- Customers change their choices under Account → Messages.

## Sending, retries and the log

Messages are written to an outbox first and sent from there, so nothing is lost if a provider is down.
The exceptions are the account emails that carry a one-time link (confirm your email, new password):
they are sent at once, and the log keeps their words without the link.

- A failed send is tried again after 1 minute, 5 minutes, 30 minutes and 2 hours, five tries in all,
  then marked failed. A message is never sent twice (each has a unique key).
- Delivery reports from Twilio and Meta update each message: sent, delivered, read, failed.
- The panel's Message log lists every message with its status and history; staff can send a failed or
  held one again, and send a test to themselves.
- The background job (`npm run jobs`, or the host's scheduler every 5 minutes) sends queued messages,
  retries, and queues bag reminders.

## TEST and LIVE

Only a production server (`APP_ENV=production`) messages everyone. On any other copy a connected
service only reaches the addresses and numbers in `MESSAGES_TEST_RECIPIENTS`; everyone else's messages
are kept in the log as held. On a developer computer with no service connected, emails are kept in the
local outbox at `/en/dev/outbox`.

## What has to be set up

Each channel needs the owner's own account; the keys go in `.env.local` or the host's settings, never
in the code. `.env.example` lists every key and where to find it.

1. **Email** (any SMTP provider): `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM`
   (and optionally `EMAIL_REPLY_TO`). Add the provider's SPF and DKIM records to the domain's DNS, or
   mail will land in spam.
2. **Text messages** (Twilio): `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_FROM` or
   `TWILIO_MESSAGING_SERVICE_SID`. Delivery reports come back to `<APP_URL>/api/messages/twilio` by
   themselves once the site has an `https` address. Check Twilio's rules for sending to Israeli numbers
   before the first campaign.
3. **WhatsApp** (Meta's WhatsApp Business Cloud API): `WHATSAPP_ACCESS_TOKEN`,
   `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`. Set the webhook in the
   Meta app to `<APP_URL>/api/messages/whatsapp`. Then submit the three templates below.

The panel's Settings → Messages page shows which channels are connected and which keys are missing.

**None of the three has been tried against the real service yet**: they follow each provider's
published API and are covered by automated tests against recorded answers. Try each with
`MESSAGES_TEST_RECIPIENTS` set to your own address and number first.

## WhatsApp templates to submit to Meta

WhatsApp only lets a business start a conversation with a template Meta has approved. Create these in
WhatsApp Manager → Message templates, category **Utility**, each in Hebrew (`he`), Arabic (`ar`) and
English (`en`), with exactly these names. `{{1}}`, `{{2}}` and `{{3}}` are the blanks the store fills in.

**`luxera_order_confirmed`** (blanks: order number, amount paid)

- en: Thank you for your order {{1}}. We received your payment of {{2}} and are preparing your pieces.
- ar: شكرًا لطلبكِ {{1}}. استلمنا دفعتكِ بقيمة {{2}} ونجهّز قطعكِ الآن.
- he: תודה על ההזמנה {{1}}. קיבלנו את התשלום בסך {{2}} ואנחנו מכינים את הפריטים שלך.

**`luxera_order_shipped`** (blanks: order number, carrier, tracking number)

- en: Your order {{1}} is on its way with {{2}}. Tracking number: {{3}}.
- ar: طلبكِ {{1}} في الطريق إليكِ مع {{2}}. رقم التتبع: {{3}}.
- he: ההזמנה {{1}} בדרך אלייך עם {{2}}. מספר מעקב: {{3}}.

**`luxera_order_delivered`** (blank: order number)

- en: Your order {{1}} has been delivered. We hope you love it.
- ar: تم تسليم طلبكِ {{1}}. نتمنى أن ينال إعجابكِ.
- he: ההזמנה {{1}} נמסרה. מקווים שתאהבי אותה.

A WhatsApp **campaign** uses a Marketing-category template you create in WhatsApp Manager for that
campaign; its name is entered in the campaign form. Meta reviews each template before it can be used.

The wording above is kept in `src/lib/messages/templates.ts` (`whatsappTemplates`); if you change it
there, submit the new wording to Meta as well.
