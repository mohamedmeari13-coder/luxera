import type { Locale } from "@/i18n/config";
import { fill, getDictionary } from "@/i18n/dictionaries";
import type { EmailContent } from "./email-layout";

/*
 * Every message the store sends, written in English, Arabic and Hebrew (the dictionaries, addressing
 * the customer in the feminine form), on the channels each one may use. A template here never looks
 * anything up: the outbox gathers the facts and fresh links when the message goes out, then asks
 * for the words.
 *
 * WhatsApp is different: a business may only start a conversation with a template Meta approved,
 * so WhatsApp messages name a template (below) and pass its blanks. The texts to submit to Meta are
 * in docs/messages.md, in all three languages.
 */

export const templateNames = [
  "verifyEmail",
  "accountExists",
  "resetPassword",
  "welcome",
  "orderConfirmed",
  "orderShipped",
  "orderDelivered",
  "refundIssued",
  "phoneCode",
  "newsletterConfirm",
  "cartReminder",
  "campaign",
  "test",
  "staffAlert",
] as const;
export type TemplateName = (typeof templateNames)[number];

export type Channel = "email" | "sms" | "whatsapp";
export type Purpose = "transactional" | "marketing";

export const templateInfo: Record<
  TemplateName,
  { purpose: Purpose; channels: Channel[]; label: string }
> = {
  verifyEmail: {
    purpose: "transactional",
    channels: ["email"],
    label: "Confirm email address",
  },
  accountExists: {
    purpose: "transactional",
    channels: ["email"],
    label: "Account already exists",
  },
  resetPassword: {
    purpose: "transactional",
    channels: ["email"],
    label: "New password link",
  },
  welcome: { purpose: "transactional", channels: ["email"], label: "Welcome" },
  orderConfirmed: {
    purpose: "transactional",
    channels: ["email", "sms", "whatsapp"],
    label: "Order and payment confirmed",
  },
  orderShipped: {
    purpose: "transactional",
    channels: ["email", "sms", "whatsapp"],
    label: "Order shipped",
  },
  orderDelivered: {
    purpose: "transactional",
    channels: ["email", "sms", "whatsapp"],
    label: "Order delivered",
  },
  refundIssued: {
    purpose: "transactional",
    channels: ["email"],
    label: "Refund sent",
  },
  phoneCode: {
    purpose: "transactional",
    channels: ["sms"],
    label: "Phone confirmation code",
  },
  newsletterConfirm: {
    purpose: "transactional",
    channels: ["email"],
    label: "Confirm newsletter subscription",
  },
  cartReminder: {
    purpose: "marketing",
    channels: ["email"],
    label: "Bag reminder",
  },
  campaign: {
    purpose: "marketing",
    channels: ["email", "sms", "whatsapp"],
    label: "Campaign",
  },
  test: {
    purpose: "transactional",
    channels: ["email", "sms", "whatsapp"],
    label: "Test from the panel",
  },
  staffAlert: {
    purpose: "transactional",
    channels: ["email"],
    label: "Security alert to staff",
  },
};

/**
 * The WhatsApp templates to submit to Meta (category "Utility"), with the wording to submit in each
 * language. {{1}}, {{2}}… are Meta's blanks, filled in the order of `blanks`.
 */
export const whatsappTemplates = {
  orderConfirmed: {
    name: "luxera_order_confirmed",
    blanks: ["number", "amount"],
    text: {
      en: "Thank you for your order {{1}}. We received your payment of {{2}} and are preparing your pieces.",
      ar: "شكرًا لطلبكِ {{1}}. استلمنا دفعتكِ بقيمة {{2}} ونجهّز قطعكِ الآن.",
      he: "תודה על ההזמנה {{1}}. קיבלנו את התשלום בסך {{2}} ואנחנו מכינים את הפריטים שלך.",
    },
  },
  orderShipped: {
    name: "luxera_order_shipped",
    blanks: ["number", "carrier", "tracking"],
    text: {
      en: "Your order {{1}} is on its way with {{2}}. Tracking number: {{3}}.",
      ar: "طلبكِ {{1}} في الطريق إليكِ مع {{2}}. رقم التتبع: {{3}}.",
      he: "ההזמנה {{1}} בדרך אלייך עם {{2}}. מספר מעקב: {{3}}.",
    },
  },
  orderDelivered: {
    name: "luxera_order_delivered",
    blanks: ["number"],
    text: {
      en: "Your order {{1}} has been delivered. We hope you love it.",
      ar: "تم تسليم طلبكِ {{1}}. نتمنى أن ينال إعجابكِ.",
      he: "ההזמנה {{1}} נמסרה. מקווים שתאהבי אותה.",
    },
  },
} as const;

type Line = { quantity: number; title: string };

export type TemplateData = {
  verifyEmail: { url: string };
  accountExists: { url: string };
  resetPassword: { url: string };
  welcome: { shopUrl: string };
  orderConfirmed: {
    number: string;
    amount: string;
    url: string;
    lines: Line[];
    /** What the coupon, points and free delivery took off, when anything did. */
    saved?: string | null;
  };
  orderShipped: {
    number: string;
    carrier: string;
    tracking: string;
    trackUrl?: string;
    url: string;
  };
  orderDelivered: { number: string; carrier: string; url: string };
  refundIssued: { number: string; amount: string; url: string };
  phoneCode: { code: string };
  newsletterConfirm: { url: string };
  cartReminder: { url: string; lines: Line[] };
  campaign: {
    subject: string;
    paragraphs: string[];
    action?: { label: string; url: string };
    smsText?: string;
    whatsappTemplate?: string;
  };
  test: Record<string, never>;
  /** To staff, in English like the panel. */
  staffAlert: { text: string; url: string };
};

export type Context = {
  brand: string;
  /** The business address, for the footer of every email (marketing law asks for one). */
  address?: string;
  /** Marketing only: where one click stops these messages. */
  unsubscribeUrl?: string;
};

export type Rendered = {
  email?: EmailContent;
  sms?: string;
  /** `language` only when it differs from the customer's (Meta's own sample is in en_US). */
  whatsapp?: { template: string; params: string[]; language?: string };
};

export function renderTemplate<T extends TemplateName>(
  name: T,
  locale: Locale,
  context: Context,
  data: TemplateData[T],
): Rendered {
  const t = getDictionary(locale).mail;
  const brand = context.brand;
  const purpose = templateInfo[name].purpose;
  const footer = [
    fill(purpose === "marketing" ? t.footerMarketing : t.footerAccount, {
      brand,
    }),
    ...(context.address ? [context.address] : []),
  ];
  const unsubscribe =
    purpose === "marketing" && context.unsubscribeUrl
      ? { label: t.unsubscribe, url: context.unsubscribeUrl }
      : undefined;
  const email = (
    content: Omit<EmailContent, "footer" | "unsubscribe">,
  ): EmailContent => ({ ...content, footer, unsubscribe });
  const lines = (items: Line[]) =>
    items.map((item) =>
      fill(t.orderLine, { quantity: String(item.quantity), title: item.title }),
    );

  switch (name) {
    case "verifyEmail": {
      const d = data as TemplateData["verifyEmail"];
      return {
        email: email({
          subject: fill(t.verifySubject, { brand }),
          paragraphs: [t.verifyBody, t.ignore],
          action: { label: t.verifyAction, url: d.url },
        }),
      };
    }
    case "accountExists": {
      const d = data as TemplateData["accountExists"];
      return {
        email: email({
          subject: fill(t.existsSubject, { brand }),
          paragraphs: [t.existsBody, t.resetBody, t.ignore],
          action: { label: t.resetAction, url: d.url },
        }),
      };
    }
    case "resetPassword": {
      const d = data as TemplateData["resetPassword"];
      return {
        email: email({
          subject: fill(t.resetSubject, { brand }),
          paragraphs: [t.resetBody, t.ignore],
          action: { label: t.resetAction, url: d.url },
        }),
      };
    }
    case "welcome": {
      const d = data as TemplateData["welcome"];
      return {
        email: email({
          subject: fill(t.welcomeSubject, { brand }),
          paragraphs: [t.welcomeBody],
          action: { label: t.welcomeAction, url: d.shopUrl },
        }),
      };
    }
    case "orderConfirmed": {
      const d = data as TemplateData["orderConfirmed"];
      return {
        email: email({
          subject: fill(t.orderSubject, { brand, number: d.number }),
          preheader: fill(t.orderTotal, { amount: d.amount }),
          paragraphs: [
            fill(t.orderBody, { amount: d.amount, number: d.number }),
          ],
          action: { label: t.orderAction, url: d.url },
          details: [
            ...lines(d.lines),
            ...(d.saved ? [fill(t.orderSaved, { amount: d.saved })] : []),
            fill(t.orderTotal, { amount: d.amount }),
          ],
        }),
        sms: fill(t.smsOrderConfirmed, {
          brand,
          number: d.number,
          amount: d.amount,
          url: d.url,
        }),
        whatsapp: {
          template: whatsappTemplates.orderConfirmed.name,
          params: [d.number, d.amount],
        },
      };
    }
    case "orderShipped": {
      const d = data as TemplateData["orderShipped"];
      return {
        email: email({
          subject: fill(t.shippedSubject, { brand, number: d.number }),
          paragraphs: [
            fill(t.shippedBody, {
              number: d.number,
              carrier: d.carrier,
              tracking: d.tracking,
            }),
            ...(d.trackUrl ? [fill(t.shippedTrack, { url: d.trackUrl })] : []),
          ],
          action: { label: t.shippedAction, url: d.url },
        }),
        sms: fill(t.smsOrderShipped, {
          brand,
          number: d.number,
          carrier: d.carrier,
          tracking: d.tracking,
        }),
        whatsapp: {
          template: whatsappTemplates.orderShipped.name,
          params: [d.number, d.carrier, d.tracking],
        },
      };
    }
    case "orderDelivered": {
      const d = data as TemplateData["orderDelivered"];
      return {
        email: email({
          subject: fill(t.deliveredSubject, { brand, number: d.number }),
          paragraphs: [
            fill(t.deliveredBody, { number: d.number, carrier: d.carrier }),
          ],
          action: { label: t.shippedAction, url: d.url },
        }),
        sms: fill(t.smsOrderDelivered, { brand, number: d.number }),
        whatsapp: {
          template: whatsappTemplates.orderDelivered.name,
          params: [d.number],
        },
      };
    }
    case "refundIssued": {
      const d = data as TemplateData["refundIssued"];
      return {
        email: email({
          subject: fill(t.refundSubject, { brand, number: d.number }),
          paragraphs: [
            fill(t.refundBody, { amount: d.amount, number: d.number }),
          ],
          action: { label: t.refundAction, url: d.url },
        }),
      };
    }
    case "phoneCode": {
      const d = data as TemplateData["phoneCode"];
      return { sms: fill(t.smsPhoneCode, { brand, code: d.code }) };
    }
    case "newsletterConfirm": {
      const d = data as TemplateData["newsletterConfirm"];
      return {
        email: email({
          subject: fill(t.newsletterSubject, { brand }),
          paragraphs: [fill(t.newsletterBody, { brand }), t.newsletterIgnore],
          action: { label: t.newsletterAction, url: d.url },
        }),
      };
    }
    case "cartReminder": {
      const d = data as TemplateData["cartReminder"];
      return {
        email: email({
          subject: fill(t.cartSubject, { brand }),
          paragraphs: [t.cartBody],
          action: { label: t.cartAction, url: d.url },
          details: lines(d.lines),
        }),
      };
    }
    case "campaign": {
      const d = data as TemplateData["campaign"];
      return {
        email: email({
          subject: d.subject,
          paragraphs: d.paragraphs,
          action: d.action,
        }),
        sms: d.smsText
          ? [
              d.smsText,
              ...(context.unsubscribeUrl
                ? [fill(t.smsStop, { url: context.unsubscribeUrl })]
                : []),
            ].join("\n")
          : undefined,
        whatsapp: d.whatsappTemplate
          ? { template: d.whatsappTemplate, params: [] }
          : undefined,
      };
    }
    case "staffAlert": {
      const d = data as TemplateData["staffAlert"];
      return {
        email: {
          subject: `${brand}: security alert`,
          paragraphs: [
            d.text,
            "You get this because you can see the Security page. Each alert is sent at most once a day.",
          ],
          action: { label: "Open the Security page", url: d.url },
          footer: [`${brand} staff panel`],
        },
      };
    }
    case "test":
      return {
        email: email({
          subject: fill(t.testSubject, { brand }),
          paragraphs: [t.testBody],
        }),
        sms: fill(t.smsTest, { brand }),
        // Meta gives every WhatsApp Business account this sample, approved from the start.
        whatsapp: { template: "hello_world", params: [], language: "en_US" },
      };
  }
  return {};
}
