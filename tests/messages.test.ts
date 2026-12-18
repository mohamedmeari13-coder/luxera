import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectPglite, type Connection } from "@/db/connect";
import * as s from "@/db/schema";
import { seedDemoCatalog } from "@/db/seed/demo";
import { seedDemoShipping } from "@/db/seed/demo-shipping";
import { seedReferenceData } from "@/db/seed/reference";
import { locales } from "@/i18n/config";
import * as bag from "@/lib/bag/core";
import { bagTax, deliveryOptions } from "@/lib/checkout/core";
import {
  smtpSettings,
  testRecipients,
  twilioSettings,
  whatsappSettings,
} from "@/lib/messages/config";
import {
  ConsentRefused,
  confirmSubscription,
  marketingAllowed,
  preferencesOf,
  setMarketing,
  subscribe,
  unsubscribe,
  unsubscribeTargetValid,
} from "@/lib/messages/consent";
import {
  MessagingRefused,
  audience,
  campaignDetail,
  cancelCampaign,
  channelStatus,
  checkCampaign,
  finishCampaigns,
  saveCampaign,
  sendCampaign,
  sendTest,
} from "@/lib/admin/messages";
import { escapeHtml, renderEmail } from "@/lib/messages/email-layout";
import {
  HIDDEN_LINK,
  LOCAL_OUTBOX,
  MessageRefused,
  applyReport,
  cancelMessage,
  deliverDue,
  enqueue,
  newsletterConfirmLink,
  retryMessage,
  routeFor,
  sendDirect,
  unsubscribeLink,
  type Delivery,
} from "@/lib/messages/outbox";
import { confirmPhoneCode, startPhoneCheck } from "@/lib/messages/phone";
import {
  renderTemplate,
  templateInfo,
  templateNames,
  type TemplateData,
} from "@/lib/messages/templates";
import {
  metaSignatureValid,
  smtpTransport,
  twilioSignature,
  twilioSignatureValid,
  twilioTransport,
  whatsappTransport,
  type Outgoing,
  type SendResult,
  type Transport,
} from "@/lib/messages/transports";
import { placeOrder } from "@/lib/orders/core";
import { createHmac } from "node:crypto";

// ---------------------------------------------------------------- words (no database)

const sampleData: { [K in keyof TemplateData]: TemplateData[K] } = {
  verifyEmail: { url: "https://shop.test/v" },
  accountExists: { url: "https://shop.test/r" },
  resetPassword: { url: "https://shop.test/r" },
  welcome: { shopUrl: "https://shop.test/en" },
  orderConfirmed: {
    number: "LX-ABC234",
    amount: "₪390",
    url: "https://shop.test/o",
    lines: [{ quantity: 1, title: "Pearl drop earrings" }],
  },
  orderShipped: {
    number: "LX-ABC234",
    carrier: "Israel Post",
    tracking: "RR123456789IL",
    trackUrl: "https://israelpost.co.il/t",
    url: "https://shop.test/o",
  },
  orderDelivered: {
    number: "LX-ABC234",
    carrier: "Israel Post",
    url: "https://shop.test/o",
  },
  refundIssued: {
    number: "LX-ABC234",
    amount: "₪90",
    url: "https://shop.test/o",
  },
  phoneCode: { code: "123456" },
  newsletterConfirm: { url: "https://shop.test/c" },
  cartReminder: {
    url: "https://shop.test/b",
    lines: [{ quantity: 2, title: "Ring" }],
  },
  campaign: {
    subject: "New pieces",
    paragraphs: ["Hello"],
    smsText: "New pieces are in.",
    whatsappTemplate: "luxera_new_pieces",
  },
  test: {},
  staffAlert: {
    text: "3 server problems in the last 24 hours.",
    url: "https://shop.test/admin/security",
  },
};

describe("message templates", () => {
  it("fill every blank in every language, on every channel they offer", () => {
    for (const locale of locales)
      for (const name of templateNames) {
        const rendered = renderTemplate(
          name,
          locale,
          { brand: "LUXÉRA", unsubscribeUrl: "https://shop.test/u" },
          sampleData[name] as never,
        );
        for (const channel of templateInfo[name].channels) {
          const text = JSON.stringify(rendered[channel]);
          expect(rendered[channel], `${name} ${channel}`).toBeTruthy();
          expect(text, `${locale} ${name}`).not.toMatch(/\{[a-z]+\}/);
        }
      }
  });

  it("put the unsubscribe link only in marketing emails", () => {
    const context = { brand: "LUXÉRA", unsubscribeUrl: "https://shop.test/u" };
    const marketing = renderTemplate(
      "cartReminder",
      "en",
      context,
      sampleData.cartReminder,
    );
    const order = renderTemplate(
      "orderConfirmed",
      "en",
      context,
      sampleData.orderConfirmed,
    );
    expect(marketing.email?.unsubscribe?.url).toBe("https://shop.test/u");
    expect(order.email?.unsubscribe).toBeUndefined();
  });

  it("lays emails out right to left in Arabic and Hebrew, and escapes text", () => {
    const content = renderTemplate(
      "orderConfirmed",
      "he",
      { brand: "LUXÉRA" },
      {
        ...sampleData.orderConfirmed,
        lines: [{ quantity: 1, title: '<script>alert("x")</script>' }],
      },
    ).email!;
    const mail = renderEmail(content, "he", "LUXÉRA");
    expect(mail.html).toContain('dir="rtl"');
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).toContain(escapeHtml('<script>alert("x")</script>'));
    expect(mail.text).toContain("https://shop.test/o");
    const english = renderEmail(content, "en", "LUXÉRA");
    expect(english.html).toContain('dir="ltr"');
  });

  it("never puts a non-web address in a button", () => {
    const mail = renderEmail(
      {
        subject: "x",
        paragraphs: [],
        action: { label: "Open", url: "javascript:alert(1)" },
        footer: [],
      },
      "en",
      "LUXÉRA",
    );
    expect(mail.html).not.toContain("javascript:");
  });
});

// ---------------------------------------------------------------- settings and services

describe("message service settings", () => {
  it("need a host and a sender for email, and a password with a user", () => {
    expect(smtpSettings({}).settings).toBeNull();
    expect(smtpSettings({ SMTP_HOST: "smtp.example.com" }).missing).toContain(
      "EMAIL_FROM",
    );
    expect(
      smtpSettings({
        SMTP_HOST: "smtp.example.com",
        EMAIL_FROM: "Shop <a@example.com>",
        SMTP_USER: "u",
      }).missing,
    ).toEqual(["SMTP_PASSWORD"]);
    const ok = smtpSettings({
      SMTP_HOST: "smtp.example.com",
      SMTP_PORT: "465",
      EMAIL_FROM: "Shop <a@example.com>",
    }).settings!;
    expect(ok.secure).toBe(true);
    expect(ok.port).toBe(465);
  });

  it("need an account, a token and a sender for SMS, and keys for WhatsApp", () => {
    expect(
      twilioSettings({ TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t" })
        .missing,
    ).toEqual(["TWILIO_FROM"]);
    expect(
      twilioSettings({
        TWILIO_ACCOUNT_SID: "AC1",
        TWILIO_AUTH_TOKEN: "t",
        TWILIO_MESSAGING_SERVICE_SID: "MG1",
      }).settings?.messagingServiceSid,
    ).toBe("MG1");
    expect(whatsappSettings({ WHATSAPP_ACCESS_TOKEN: "x" }).missing).toEqual([
      "WHATSAPP_PHONE_NUMBER_ID",
    ]);
    expect(
      whatsappSettings({
        WHATSAPP_ACCESS_TOKEN: "x",
        WHATSAPP_PHONE_NUMBER_ID: "1",
        WHATSAPP_API_VERSION: "latest",
      }).settings?.version,
    ).toBe("v23.0");
  });

  it("read the test list in a normal form", () => {
    const list = testRecipients({
      MESSAGES_TEST_RECIPIENTS: "Owner@Example.com, +972 50-123 4567",
    });
    expect(list.has("owner@example.com")).toBe(true);
    expect(list.has("+972501234567")).toBe(true);
  });

  it("route messages: production to everyone, elsewhere only the test list", () => {
    const transport: Transport = async () => ({ ok: true });
    const base = {
      transports: { email: transport },
      providers: { email: "smtp" },
      appUrl: "https://shop.test",
      testRecipients: new Set(["owner@example.com"]),
    };
    expect(
      routeFor({ ...base, env: "production" }, "email", "a@b.com").kind,
    ).toBe("send");
    expect(
      routeFor({ ...base, env: "staging" }, "email", "owner@example.com").kind,
    ).toBe("send");
    const held = routeFor({ ...base, env: "staging" }, "email", "a@b.com");
    expect(held.kind).toBe("skip");
    expect(routeFor({ ...base, env: "local" }, "email", "a@b.com").kind).toBe(
      "outbox",
    );
    expect(
      routeFor({ ...base, env: "staging" }, "sms", "+972501234567"),
    ).toEqual({
      kind: "skip",
      reason: "No SMS service is connected.",
    });
  });
});

describe("message services", () => {
  it("send email over SMTP; a 5xx refusal is final, a 4xx is retried", async () => {
    const settings = smtpSettings({
      SMTP_HOST: "smtp.example.com",
      EMAIL_FROM: "Shop <shop@example.com>",
    }).settings!;
    const sent: Array<Record<string, unknown>> = [];
    const ok = smtpTransport(settings, {
      sendMail: async (mail) => {
        sent.push(mail);
        return { messageId: "<1@example.com>" };
      },
    });
    const message: Outgoing = {
      channel: "email",
      to: "dana@example.com",
      subject: "Hi",
      html: "<p>Hi</p>",
      text: "Hi",
      unsubscribeUrl: "https://shop.test/api/messages/unsubscribe?t=x",
    };
    expect(await ok(message)).toEqual({ ok: true, id: "<1@example.com>" });
    expect(
      (sent[0]!.headers as Record<string, string>)["List-Unsubscribe-Post"],
    ).toBe("List-Unsubscribe=One-Click");
    const refuse = (code: number) =>
      smtpTransport(settings, {
        sendMail: async () => {
          throw Object.assign(new Error("refused"), { responseCode: code });
        },
      });
    expect(await refuse(550)(message)).toMatchObject({
      ok: false,
      permanent: true,
    });
    expect(await refuse(421)(message)).toMatchObject({
      ok: false,
      permanent: false,
    });
  });

  it("send SMS through Twilio with the account's key and a report address", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const send = twilioTransport(
      { accountSid: "AC123", authToken: "secret", from: "+15005550006" },
      "https://shop.test/api/messages/twilio",
      async (url, init) => {
        calls.push({ url, init });
        return new Response(JSON.stringify({ sid: "SM1", status: "queued" }), {
          status: 201,
        });
      },
    );
    const result = await send({
      channel: "sms",
      to: "+972501234567",
      text: "Hi",
    });
    expect(result).toEqual({ ok: true, id: "SM1" });
    expect(calls[0]!.url).toBe(
      "https://api.twilio.com/2010-04-01/Accounts/AC123/Messages.json",
    );
    const body = new URLSearchParams(String(calls[0]!.init.body));
    expect(body.get("To")).toBe("+972501234567");
    expect(body.get("From")).toBe("+15005550006");
    expect(body.get("StatusCallback")).toBe(
      "https://shop.test/api/messages/twilio",
    );
    expect(
      (calls[0]!.init.headers as Record<string, string>).Authorization,
    ).toBe(`Basic ${Buffer.from("AC123:secret").toString("base64")}`);
    const failing = (status: number) =>
      twilioTransport(
        { accountSid: "AC1", authToken: "t", from: "+1" },
        null,
        async () =>
          new Response(JSON.stringify({ code: 21211, message: "invalid To" }), {
            status,
          }),
      );
    expect(
      await failing(400)({ channel: "sms", to: "+1", text: "x" }),
    ).toMatchObject({
      ok: false,
      permanent: true,
    });
    expect(
      await failing(429)({ channel: "sms", to: "+1", text: "x" }),
    ).toMatchObject({
      ok: false,
      permanent: false,
    });
  });

  it("checks Twilio's signature over the address and sorted fields", () => {
    const params = {
      MessageStatus: "delivered",
      MessageSid: "SM1",
      AccountSid: "AC1",
    };
    const url = "https://shop.test/api/messages/twilio";
    const expected = createHmac("sha1", "token")
      .update(`${url}AccountSidAC1MessageSidSM1MessageStatusdelivered`)
      .digest("base64");
    expect(twilioSignature("token", url, params)).toBe(expected);
    expect(twilioSignatureValid("token", url, params, expected)).toBe(true);
    expect(
      twilioSignatureValid(
        "token",
        url,
        { ...params, MessageStatus: "failed" },
        expected,
      ),
    ).toBe(false);
    expect(twilioSignatureValid("token", url, params, null)).toBe(false);
  });

  it("sends WhatsApp templates in Meta's shape and checks Meta's signature", async () => {
    let body: Record<string, unknown> = {};
    const send = whatsappTransport(
      { token: "tok", phoneNumberId: "123", version: "v23.0" },
      async (url, init) => {
        expect(url).toBe("https://graph.facebook.com/v23.0/123/messages");
        body = JSON.parse(String(init.body));
        return new Response(JSON.stringify({ messages: [{ id: "wamid.1" }] }));
      },
    );
    const result = await send({
      channel: "whatsapp",
      to: "+972 50-123 4567",
      template: "luxera_order_confirmed",
      language: "he",
      params: ["LX-ABC234", "₪390"],
    });
    expect(result).toEqual({ ok: true, id: "wamid.1" });
    expect(body).toMatchObject({
      messaging_product: "whatsapp",
      to: "972501234567",
      type: "template",
      template: {
        name: "luxera_order_confirmed",
        language: { code: "he" },
        components: [
          {
            type: "body",
            parameters: [
              { type: "text", text: "LX-ABC234" },
              { type: "text", text: "₪390" },
            ],
          },
        ],
      },
    });
    const raw = '{"entry":[]}';
    const signature = `sha256=${createHmac("sha256", "app-secret").update(raw).digest("hex")}`;
    expect(metaSignatureValid("app-secret", raw, signature)).toBe(true);
    expect(metaSignatureValid("app-secret", `${raw} `, signature)).toBe(false);
    expect(metaSignatureValid("app-secret", raw, null)).toBe(false);
  });
});

// ---------------------------------------------------------------- the outbox (database)

let connection: Connection;
let db: Connection["db"];

beforeAll(async () => {
  connection = connectPglite();
  await connection.migrate();
  await seedReferenceData(connection.db);
  await seedDemoCatalog(connection.db);
  await seedDemoShipping(connection.db);
  db = connection.db;
});

afterAll(async () => {
  await connection.close();
});

const local: Delivery = {
  transports: {},
  providers: {},
  env: "test",
  testRecipients: new Set(),
  appUrl: "https://shop.test",
};

/** A production server whose services are fakes that record what they were given. */
function live(results: SendResult[] = []) {
  const sent: Outgoing[] = [];
  const transport: Transport = async (message) => {
    sent.push(message);
    return results.shift() ?? { ok: true, id: `id-${sent.length}` };
  };
  const delivery: Delivery = {
    transports: { email: transport, sms: transport, whatsapp: transport },
    providers: { email: "smtp", sms: "twilio", whatsapp: "whatsapp" },
    env: "production",
    testRecipients: new Set(),
    appUrl: "https://shop.test",
  };
  return { delivery, sent };
}

async function row(id: string) {
  const [found] = await db
    .select()
    .from(s.notifications)
    .where(eq(s.notifications.id, id));
  return found!;
}

/** Makes every queued row due now, as if the wait had passed. */
async function timePasses() {
  await db
    .update(s.notifications)
    .set({ nextAttemptAt: new Date(Date.now() - 1000) })
    .where(eq(s.notifications.status, "queued"));
}

async function anOrder(updatesChannel: "sms" | "whatsapp" | null = null) {
  const [variant] = await db
    .select({ id: s.productVariants.id })
    .from(s.productVariants)
    .where(eq(s.productVariants.sku, "LX-RG-001-SILVER-54"));
  await db
    .update(s.inventory)
    .set({ onHand: 50, reserved: 0 })
    .where(eq(s.inventory.variantId, variant!.id));
  const bagId = await bag.createBag(
    db,
    { userId: null, tokenHash: `t-${Math.random()}` },
    "he",
    "ILS",
  );
  await bag.addToBag(db, bagId, variant!.id, 1);
  const view = await bag.viewBag(db, bagId, "he", "ILS");
  const { options } = await deliveryOptions(
    db,
    { countryCode: "IL" },
    view,
    "he",
  );
  const method = options[0]!;
  return placeOrder(db, {
    cartId: bagId,
    view,
    email: "dana@example.com",
    address: {
      fullName: "Dana Levi",
      line1: "Rothschild 1",
      city: "Tel Aviv",
      countryCode: "IL",
      phone: "+972501234567",
    },
    method,
    userId: null,
    locale: "he",
    tax: await bagTax(db, view, "IL", method),
    incoterm: null,
    updatesChannel,
  });
}

describe("the outbox", () => {
  it("sends an order message once, with a fresh link that is not kept in the log", async () => {
    const order = await anOrder("whatsapp");
    const [saved] = await db
      .select({ updates: s.orders.updatesChannel })
      .from(s.orders)
      .where(eq(s.orders.id, order.orderId));
    expect(saved?.updates).toBe("whatsapp");
    const key = `order:${order.orderId}:confirmed`;
    const id = await enqueue(db, {
      template: "orderConfirmed",
      channel: "email",
      recipient: "Dana@Example.com",
      locale: "he",
      orderId: order.orderId,
      refs: { orderId: order.orderId },
      dedupeKey: key,
    });
    expect(id).toBeTruthy();
    expect(
      await enqueue(db, {
        template: "orderConfirmed",
        channel: "email",
        recipient: "dana@example.com",
        locale: "he",
        refs: { orderId: order.orderId },
        dedupeKey: key,
      }),
    ).toBeNull();
    const { delivery, sent } = live();
    const result = await deliverDue(db, delivery, { ids: [id!] });
    expect(result.sent).toBe(1);
    const message = sent[0] as Extract<Outgoing, { channel: "email" }>;
    expect(message.to).toBe("dana@example.com");
    expect(message.subject).toContain(order.number);
    expect(message.html).toContain('dir="rtl"');
    const link = message.text.match(
      /https:\/\/shop\.test\/he\/order\/\S+/,
    )?.[0];
    expect(link).toBeTruthy();
    const stored = await row(id!);
    expect(stored.status).toBe("sent");
    expect(stored.providerMessageId).toBe("id-1");
    expect(JSON.stringify(stored.payload)).not.toContain("?k=");
    expect(JSON.stringify(stored.payload)).toContain(HIDDEN_LINK);
    const links = await db
      .select()
      .from(s.orderAccessLinks)
      .where(eq(s.orderAccessLinks.orderId, order.orderId));
    expect(links.map((l) => l.purpose)).toContain("confirmation");
  });

  it("tries a passing failure again later, up to five times, then stops", async () => {
    const order = await anOrder();
    const busy: SendResult = {
      ok: false,
      permanent: false,
      error: "SMTP 421 busy",
    };
    const { delivery } = live([busy, busy, busy, busy, busy]);
    const id = (await enqueue(db, {
      template: "orderConfirmed",
      channel: "email",
      recipient: "dana@example.com",
      locale: "en",
      refs: { orderId: order.orderId },
    }))!;
    await deliverDue(db, delivery, { ids: [id] });
    let current = await row(id);
    expect(current.status).toBe("queued");
    expect(current.attempts).toBe(1);
    expect(current.nextAttemptAt.getTime()).toBeGreaterThan(
      Date.now() + 50_000,
    );
    // Not due yet: nothing happens.
    expect((await deliverDue(db, delivery, { ids: [id] })).retry).toBe(0);
    for (let i = 0; i < 4; i++) {
      await timePasses();
      await deliverDue(db, delivery, { ids: [id] });
    }
    current = await row(id);
    expect(current.status).toBe("failed");
    expect(current.attempts).toBe(5);
    expect(current.lastError).toContain("421");
  });

  it("stops at once on a final refusal, and staff can queue it again", async () => {
    const order = await anOrder();
    const { delivery } = live([
      { ok: false, permanent: true, error: "SMTP 550 no such mailbox" },
    ]);
    const id = (await enqueue(db, {
      template: "orderConfirmed",
      channel: "email",
      recipient: "nobody@example.com",
      locale: "en",
      refs: { orderId: order.orderId },
    }))!;
    await deliverDue(db, delivery, { ids: [id] });
    expect((await row(id)).status).toBe("failed");
    await retryMessage(db, id);
    const again = await row(id);
    expect(again.status).toBe("queued");
    expect(again.attempts).toBe(0);
    await deliverDue(db, delivery, { ids: [id] });
    expect((await row(id)).status).toBe("sent");
    await expect(cancelMessage(db, id)).rejects.toThrow(MessageRefused);
  });

  it("holds messages on a test server unless the recipient is on the test list", async () => {
    const order = await anOrder();
    const { delivery, sent } = live();
    const staging = { ...delivery, env: "staging" as const };
    const id = (await enqueue(db, {
      template: "orderConfirmed",
      channel: "email",
      recipient: "customer@example.com",
      locale: "en",
      refs: { orderId: order.orderId },
    }))!;
    await deliverDue(db, staging, { ids: [id] });
    const held = await row(id);
    expect(held.status).toBe("cancelled");
    expect(held.lastError).toContain("MESSAGES_TEST_RECIPIENTS");
    expect(sent).toHaveLength(0);
  });

  it("keeps links in the local outbox on a developer machine", async () => {
    const order = await anOrder();
    const id = (await enqueue(db, {
      template: "orderConfirmed",
      channel: "sms",
      recipient: "+972 50 123 4567",
      locale: "ar",
      refs: { orderId: order.orderId },
    }))!;
    await deliverDue(db, local, { ids: [id] });
    const stored = await row(id);
    expect(stored.provider).toBe(LOCAL_OUTBOX);
    expect(stored.recipient).toBe("+972501234567");
    expect((stored.payload as { text: string }).text).toContain("?k=");
  });

  it("moves a message forward with the service's reports, never back", async () => {
    const order = await anOrder();
    const { delivery } = live([{ ok: true, id: "SM-report" }]);
    const id = (await enqueue(db, {
      template: "orderConfirmed",
      channel: "sms",
      recipient: "+972501234567",
      locale: "en",
      refs: { orderId: order.orderId },
    }))!;
    await deliverDue(db, delivery, { ids: [id] });
    const report = (status: "sent" | "delivered" | "read" | "failed") =>
      applyReport(db, {
        provider: "twilio",
        providerMessageId: "SM-report",
        status,
      });
    expect(await report("delivered")).toBe(true);
    await report("sent");
    expect((await row(id)).status).toBe("delivered");
    await report("failed");
    expect((await row(id)).status).toBe("delivered");
    await report("read");
    const read = await row(id);
    expect(read.status).toBe("read");
    expect(read.deliveredAt).toBeTruthy();
    expect(
      await applyReport(db, {
        provider: "twilio",
        providerMessageId: "unknown",
        status: "sent",
      }),
    ).toBe(false);
  });

  it("sends one-time messages at once and never keeps their secret", async () => {
    const { delivery, sent } = live();
    expect(
      await sendDirect(db, delivery, {
        template: "resetPassword",
        channel: "email",
        recipient: "dana@example.com",
        locale: "en",
        data: { url: "https://shop.test/en/account/reset?token=SECRET123" },
      }),
    ).toBe("sent");
    expect((sent[0] as { text: string }).text).toContain("SECRET123");
    const [stored] = await db
      .select()
      .from(s.notifications)
      .where(eq(s.notifications.template, "resetPassword"));
    expect(JSON.stringify(stored!.payload)).not.toContain("SECRET123");
    await expect(retryMessage(db, stored!.id)).rejects.toThrow(/one-time/);
    // No email service on a deployed site: nothing is claimed and nothing is written.
    const before = await db.$count(s.notifications);
    expect(
      await sendDirect(
        db,
        { ...local, env: "production" },
        {
          template: "resetPassword",
          channel: "email",
          recipient: "dana@example.com",
          locale: "en",
          data: { url: "https://shop.test/x" },
        },
      ),
    ).toBe("unavailable");
    expect(await db.$count(s.notifications)).toBe(before);
  });

  it("tries again a message left half-sent by a stopped server", async () => {
    const order = await anOrder();
    const id = (await enqueue(db, {
      template: "orderConfirmed",
      channel: "email",
      recipient: "dana@example.com",
      locale: "en",
      refs: { orderId: order.orderId },
    }))!;
    await db
      .update(s.notifications)
      .set({
        status: "sending",
        attempts: 1,
        updatedAt: new Date(Date.now() - 20 * 60_000),
      })
      .where(eq(s.notifications.id, id));
    const { delivery } = live();
    const result = await deliverDue(db, delivery);
    expect(result.recovered).toBeGreaterThanOrEqual(1);
    expect((await row(id)).status).toBe("sent");
  });
});

// ---------------------------------------------------------------- consent

async function aCustomer(email: string, verified = true) {
  const [user] = await db
    .insert(s.users)
    .values({ email, name: "Dana Levi", emailVerified: verified })
    .returning({ id: s.users.id });
  return user!.id;
}

describe("consent", () => {
  it("needs a confirmed newsletter sign-up before marketing email goes to a guest", async () => {
    const email = "guest-news@example.com";
    const first = await subscribe(db, {
      email,
      locale: "ar",
      source: "footer",
    });
    expect(first.sendConfirmation).toBe(true);
    // Asking again within ten minutes sends nothing new.
    expect(
      (await subscribe(db, { email, locale: "ar", source: "footer" }))
        .sendConfirmation,
    ).toBe(false);
    expect(
      await marketingAllowed(db, {
        userId: null,
        recipient: email,
        channel: "email",
      }),
    ).toBe(false);
    const link = new URL(
      newsletterConfirmLink(
        "https://shop.test",
        "ar",
        first.id,
        first.requestedAt,
      ),
    );
    expect(link.pathname).toBe("/ar/newsletter/confirm");
    expect(await confirmSubscription(db, first.id, "forged")).toBe("invalid");
    expect(
      await confirmSubscription(db, first.id, link.searchParams.get("k")),
    ).toBe("confirmed");
    expect(
      await confirmSubscription(db, first.id, link.searchParams.get("k")),
    ).toBe("already");
    expect(
      await marketingAllowed(db, {
        userId: null,
        recipient: email,
        channel: "email",
      }),
    ).toBe(true);
  });

  it("refuses an old confirmation link", async () => {
    const sub = await subscribe(db, {
      email: "late@example.com",
      locale: "en",
      source: "footer",
    });
    const k = new URL(
      newsletterConfirmLink("https://shop.test", "en", sub.id, sub.requestedAt),
    ).searchParams.get("k");
    const later = new Date(Date.now() + 8 * 86_400_000);
    expect(await confirmSubscription(db, sub.id, k, later)).toBe("expired");
  });

  it("sends marketing with a working unsubscribe link, and stops it after one click", async () => {
    const email = "guest-news@example.com";
    const [campaign] = await db
      .insert(s.marketingCampaigns)
      .values({
        name: "Winter",
        channel: "email",
        content: {
          email: {
            en: { subject: "Winter pieces", body: "New pieces.\n\nSee them." },
            ar: { subject: "قطع الشتاء", body: "قطع جديدة." },
          },
        },
        status: "sending",
      })
      .returning();
    const { delivery, sent } = live();
    const id = (await enqueue(db, {
      template: "campaign",
      channel: "email",
      recipient: email,
      locale: "ar",
      campaignId: campaign!.id,
      refs: { campaignId: campaign!.id },
    }))!;
    await deliverDue(db, delivery, { ids: [id] });
    const message = sent[0] as Extract<Outgoing, { channel: "email" }>;
    expect(message.subject).toBe("قطع الشتاء");
    expect(message.unsubscribeUrl).toContain("/api/messages/unsubscribe?");
    const page = message.text.match(
      /https:\/\/shop\.test\/ar\/unsubscribe\?\S+/,
    )?.[0];
    expect(page).toBeTruthy();
    const url = new URL(page!);
    const who = url.searchParams.get("t");
    expect(unsubscribeTargetValid(who, url.searchParams.get("k"))).toBe(true);
    expect(unsubscribeTargetValid(who, "forged")).toBe(false);
    // A second message waits in the queue; unsubscribing cancels it.
    const waiting = (await enqueue(db, {
      template: "campaign",
      channel: "email",
      recipient: email,
      locale: "ar",
      refs: { campaignId: campaign!.id },
    }))!;
    expect(await unsubscribe(db, who!)).toBe(true);
    expect((await row(waiting)).status).toBe("cancelled");
    expect(
      await marketingAllowed(db, {
        userId: null,
        recipient: email,
        channel: "email",
      }),
    ).toBe(false);
  });

  it("cancels marketing to someone who never agreed", async () => {
    const id = (await enqueue(db, {
      template: "campaign",
      channel: "email",
      recipient: "stranger@example.com",
      locale: "en",
      refs: { campaignId: crypto.randomUUID() },
    }))!;
    await deliverDue(db, live().delivery, { ids: [id] });
    expect((await row(id)).status).toBe("cancelled");
  });

  it("asks for a confirmed phone before marketing by SMS or WhatsApp", async () => {
    const userId = await aCustomer("phone@example.com");
    await expect(
      setMarketing(db, {
        userId,
        channel: "sms",
        enabled: true,
        source: "account",
      }),
    ).rejects.toThrow(ConsentRefused);
    await db
      .insert(s.customerProfiles)
      .values({ userId, phone: "+972501112233" });
    expect(
      await startPhoneCheck(db, local, {
        userId,
        phone: "+972501112233",
        locale: "he",
      }),
    ).toBe("sent");
    const [message] = await db
      .select()
      .from(s.notifications)
      .where(eq(s.notifications.template, "phoneCode"));
    const code = (message!.payload as { text: string }).text.match(/\d{6}/)![0];
    const wrong = code === "000000" ? "111111" : "000000";
    expect(await confirmPhoneCode(db, { userId, code: wrong })).toBe("wrong");
    expect(await confirmPhoneCode(db, { userId, code })).toBe("confirmed");
    expect(await confirmPhoneCode(db, { userId, code })).toBe("expired");
    await setMarketing(db, {
      userId,
      channel: "whatsapp",
      enabled: true,
      source: "account",
    });
    const prefs = (await preferencesOf(db, userId))!;
    expect(prefs.phone.verified).toBe(true);
    expect(prefs.whatsapp).toBe(true);
    expect(prefs.sms).toBe(false);
    expect(
      await marketingAllowed(db, {
        userId,
        recipient: "+972501112233",
        channel: "whatsapp",
      }),
    ).toBe(true);
    // A different number is not the confirmed one.
    expect(
      await marketingAllowed(db, {
        userId,
        recipient: "+972509999999",
        channel: "whatsapp",
      }),
    ).toBe(false);
    const [pref] = await db
      .select()
      .from(s.notificationPreferences)
      .where(eq(s.notificationPreferences.userId, userId));
    expect(pref?.consentAt).toBeTruthy();
    expect(pref?.consentSource).toBe("account");
  });

  it("limits codes to three a quarter of an hour", async () => {
    const userId = await aCustomer("codes@example.com");
    const ask = () =>
      startPhoneCheck(db, local, {
        userId,
        phone: "+972501112244",
        locale: "en",
      });
    expect(await ask()).toBe("sent");
    expect(await ask()).toBe("sent");
    expect(await ask()).toBe("sent");
    expect(await ask()).toBe("limited");
    expect(
      await startPhoneCheck(db, local, { userId, phone: "050", locale: "en" }),
    ).toBe("invalid");
  });

  it("lets a signed-in customer switch email offers on and off, ending a newsletter sign-up too", async () => {
    const userId = await aCustomer("member@example.com");
    await setMarketing(db, {
      userId,
      channel: "email",
      enabled: true,
      source: "account",
    });
    expect(
      await marketingAllowed(db, {
        userId,
        recipient: "member@example.com",
        channel: "email",
      }),
    ).toBe(true);
    const link = new URL(
      unsubscribeLink("https://shop.test", "en", `u:${userId}`),
    );
    expect(await unsubscribe(db, link.searchParams.get("t")!)).toBe(true);
    expect((await preferencesOf(db, userId))!.email.marketing).toBe(false);
    const unconfirmed = await aCustomer("new@example.com", false);
    await expect(
      setMarketing(db, {
        userId: unconfirmed,
        channel: "email",
        enabled: true,
        source: "account",
      }),
    ).rejects.toThrow(ConsentRefused);
  });
});

// ---------------------------------------------------------------- the panel

describe("the panel's messaging", () => {
  it("names missing keys without ever showing a key", () => {
    const status = channelStatus({
      APP_ENV: "production",
      SMTP_HOST: "smtp.example.com",
      TWILIO_ACCOUNT_SID: "AC1",
      TWILIO_AUTH_TOKEN: "secret-token",
    });
    expect(status.find((c) => c.channel === "email")).toMatchObject({
      state: "missing",
      missing: ["EMAIL_FROM"],
    });
    expect(status.find((c) => c.channel === "sms")).toMatchObject({
      state: "missing",
      missing: ["TWILIO_FROM"],
    });
    expect(status.find((c) => c.channel === "whatsapp")?.state).toBe("off");
    expect(JSON.stringify(status)).not.toContain("secret-token");
    expect(channelStatus({ APP_ENV: "local" })[0]!.state).toBe("local");
  });

  it("says plainly where a test went", async () => {
    const [staff] = await db
      .insert(s.users)
      .values({ email: "owner-test@example.com", name: "Owner" })
      .returning({ id: s.users.id });
    const kept = await sendTest(db, local, {
      channel: "email",
      recipient: "Me@Example.com",
      staffId: staff!.id,
    });
    expect(kept).toContain("local outbox");
    const { delivery } = live();
    await expect(
      sendTest(
        db,
        { ...delivery, env: "staging" },
        {
          channel: "sms",
          recipient: "+972501234567",
          staffId: staff!.id,
        },
      ),
    ).rejects.toThrow(/MESSAGES_TEST_RECIPIENTS/);
    expect(
      await sendTest(db, delivery, {
        channel: "whatsapp",
        recipient: "+972501234567",
        staffId: staff!.id,
      }),
    ).toContain("Handed to the WhatsApp service");
    await expect(
      sendTest(db, delivery, {
        channel: "sms",
        recipient: "050",
        staffId: staff!.id,
      }),
    ).rejects.toThrow(MessagingRefused);
  });

  it("checks a campaign before saving it", () => {
    expect(
      checkCampaign({ name: "", channel: "email", content: {} }),
    ).toMatchObject({ name: expect.any(String), content: expect.any(String) });
    expect(
      checkCampaign({
        name: "Winter",
        channel: "email",
        content: {
          he: undefined,
          email: {
            he: { subject: "חורף", body: "פריטים חדשים", buttonLabel: "לחנות" },
          },
        } as never,
      }),
    ).toHaveProperty("button_he");
    expect(
      checkCampaign({
        name: "Winter",
        channel: "email",
        content: {
          email: {
            en: {
              subject: "Winter",
              body: "New",
              buttonLabel: "Shop",
              buttonUrl: "javascript:alert(1)",
            },
          },
        },
      }),
    ).toHaveProperty("button_en");
    expect(
      checkCampaign({
        name: "Promo",
        channel: "whatsapp",
        content: { whatsappTemplate: "New Pieces!" },
      }),
    ).toHaveProperty("whatsappTemplate");
    expect(
      checkCampaign({
        name: "Promo",
        channel: "sms",
        content: { sms: { ar: "قطع جديدة" } },
      }),
    ).toEqual({});
  });

  it("sends a campaign only to people who agreed, once, in their language", async () => {
    const [staff] = await db
      .insert(s.users)
      .values({ email: "marketer@example.com", name: "Marketer" })
      .returning({ id: s.users.id });
    // Agreed in their account, confirmed email, prefers Hebrew.
    const member = await aCustomer("agreed@example.com");
    await db
      .update(s.users)
      .set({ preferredLocale: "he" })
      .where(eq(s.users.id, member));
    await setMarketing(db, {
      userId: member,
      channel: "email",
      enabled: true,
      source: "account",
    });
    // Signed up in the footer but never confirmed: left out.
    await subscribe(db, {
      email: "unconfirmed@example.com",
      locale: "en",
      source: "footer",
    });
    // A customer who never agreed: left out.
    await aCustomer("silent@example.com");
    const people = await audience(db, "email");
    const addresses = people.map((p) => p.recipient);
    expect(addresses).toContain("agreed@example.com");
    expect(addresses).not.toContain("unconfirmed@example.com");
    expect(addresses).not.toContain("silent@example.com");
    expect(
      people.find((p) => p.recipient === "agreed@example.com")?.locale,
    ).toBe("he");
    const id = await saveCampaign(
      db,
      null,
      {
        name: "Spring",
        channel: "email",
        content: {
          email: {
            en: { subject: "Spring pieces", body: "New pieces are here." },
            he: { subject: "פריטי האביב", body: "פריטים חדשים הגיעו." },
          },
        },
      },
      staff!.id,
    );
    const queued = await sendCampaign(db, id, staff!.id);
    expect(queued).toBe(people.length);
    await expect(sendCampaign(db, id, staff!.id)).rejects.toThrow(
      MessagingRefused,
    );
    await expect(
      saveCampaign(
        db,
        id,
        { name: "Changed", channel: "email", content: {} },
        staff!.id,
      ),
    ).rejects.toThrow(MessagingRefused);
    const { delivery, sent } = live();
    await deliverDue(db, delivery, { limit: 500 });
    const toMember = sent.find(
      (m) => m.channel === "email" && m.to === "agreed@example.com",
    ) as Extract<Outgoing, { channel: "email" }>;
    expect(toMember.subject).toBe("פריטי האביב");
    expect(toMember.unsubscribeUrl).toBeTruthy();
    expect(sent.filter((m) => m.to === "agreed@example.com")).toHaveLength(1);
    expect(await finishCampaigns(db)).toBeGreaterThanOrEqual(1);
    const detail = (await campaignDetail(db, id))!;
    expect(detail.campaign.status).toBe("sent");
    expect(detail.counts.sent).toBe(queued);
  });

  it("stops the rest of a campaign", async () => {
    const [staff] = await db
      .insert(s.users)
      .values({ email: "stopper@example.com", name: "Stopper" })
      .returning({ id: s.users.id });
    const id = await saveCampaign(
      db,
      null,
      {
        name: "Too early",
        channel: "email",
        content: { email: { en: { subject: "Soon", body: "Soon." } } },
      },
      staff!.id,
    );
    const queued = await sendCampaign(db, id, staff!.id);
    expect(await cancelCampaign(db, id, staff!.id)).toBe(queued);
    const detail = (await campaignDetail(db, id))!;
    expect(detail.campaign.status).toBe("cancelled");
    expect(detail.counts.cancelled).toBe(queued);
    await expect(cancelCampaign(db, id, staff!.id)).rejects.toThrow(
      MessagingRefused,
    );
  });

  it("refuses a campaign nobody agreed to receive", async () => {
    const [staff] = await db
      .insert(s.users)
      .values({ email: "lonely@example.com", name: "Lonely" })
      .returning({ id: s.users.id });
    const id = await saveCampaign(
      db,
      null,
      {
        name: "Texts",
        channel: "sms",
        content: { sms: { en: "Hello" } },
      },
      staff!.id,
    );
    // Only the confirmed-phone customer from the consent tests may get SMS, and they chose WhatsApp.
    await expect(sendCampaign(db, id, staff!.id)).rejects.toThrow(/Nobody/);
  });
});
