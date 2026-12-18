import type { Metadata } from "next";
import Link from "next/link";
import { TestMessageForm } from "@/components/admin/MessageForms";
import {
  Facts,
  NoAccess,
  PageHeader,
  Panel,
  Pill,
} from "@/components/admin/ui";
import { buttonClasses } from "@/components/ui/Button";
import { channelNames, channelStatus } from "@/lib/admin/messages";
import { env } from "@/lib/env";
import { appEnv, testRecipients } from "@/lib/messages/config";
import { whatsappTemplates } from "@/lib/messages/templates";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Message settings" };

const keysHelp = {
  email:
    "Any email service that offers SMTP works (your host's mailbox, Google Workspace, Microsoft 365, Brevo, Postmark, Amazon SES…). Use an address on the store's own domain as the sender.",
  sms: "A Twilio account with a phone number or a messaging service that can send to your customers' countries.",
  whatsapp:
    "A WhatsApp Business account on Meta's Cloud API, with a permanent access token and the phone number's ID.",
} as const;

const keyNames = {
  email:
    "SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, EMAIL_FROM, EMAIL_REPLY_TO (optional)",
  sms: "TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM or TWILIO_MESSAGING_SERVICE_SID",
  whatsapp:
    "WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_APP_SECRET, WHATSAPP_VERIFY_TOKEN",
} as const;

export default async function MessageSettingsPage() {
  const member = await requireStaff();
  if (!can(member, "settings.messages"))
    return <NoAccess what="message settings" />;
  const status = channelStatus();
  const where = appEnv();
  const testers = testRecipients().size;
  const appUrl = env().APP_URL;
  const https = appUrl.startsWith("https://");
  return (
    <>
      <PageHeader
        title="Message settings"
        description="The services that carry the store's emails, text messages and WhatsApp messages. Their keys live in the server settings, never in this panel."
        actions={
          <Link
            href="/admin/messages"
            className={buttonClasses("outline", "sm")}
          >
            Message log
          </Link>
        }
      />
      <Panel title="Where messages go from this server">
        <p className="text-[0.9375rem]">
          {where === "production"
            ? "This is the live store: messages go to customers through the connected services."
            : where === "staging"
              ? `This is a test copy of the store: messages go out only to the ${testers} ${testers === 1 ? "address or number" : "addresses and numbers"} listed in MESSAGES_TEST_RECIPIENTS. Everyone else's are held and shown as "Not sent" in the log.`
              : "This is a computer for building the store: messages stay in the local outbox (/en/dev/outbox) and nothing is sent, unless a service is connected and the recipient is listed in MESSAGES_TEST_RECIPIENTS."}
        </p>
        <p className="text-sm text-taupe">
          Failed messages are tried again after 1 minute, 5 minutes, 30 minutes
          and 2 hours, then marked failed. One-time codes and sign-in links are
          never sent twice.
        </p>
      </Panel>
      {status.map((channel) => (
        <Panel
          key={channel.channel}
          title={channelNames[channel.channel]}
          actions={
            channel.state === "connected" ? (
              <Pill tone="emerald">Connected: {channel.service}</Pill>
            ) : channel.state === "local" ? (
              <Pill tone="sapphire">Local outbox</Pill>
            ) : channel.state === "missing" ? (
              <Pill tone="garnet">Keys missing</Pill>
            ) : (
              <Pill tone="neutral">Not connected</Pill>
            )
          }
        >
          {channel.state === "connected" ? (
            <p className="text-[0.9375rem]">
              Sending through {channel.service}.
              {channel.channel === "whatsapp" &&
                " Order updates go as the templates below, once Meta approves them."}
            </p>
          ) : (
            <>
              <p className="text-[0.9375rem]">{keysHelp[channel.channel]}</p>
              <Facts
                items={[
                  ["Server settings", keyNames[channel.channel]],
                  ...(channel.missing.length > 0 && channel.state === "missing"
                    ? ([["Still missing", channel.missing.join(", ")]] as Array<
                        [string, string]
                      >)
                    : []),
                ]}
              />
              {channel.state === "local" && (
                <p className="text-sm text-taupe">
                  Until then, on this computer, these messages are kept in the
                  local outbox so the store can be tried end to end.
                </p>
              )}
            </>
          )}
          {(channel.state === "connected" || channel.state === "local") && (
            <TestMessageForm
              channel={channel.channel}
              placeholder={
                channel.channel === "email"
                  ? "you@example.com"
                  : "+972 50 123 4567"
              }
            />
          )}
          {channel.channel === "whatsapp" && channel.state === "connected" && (
            <p className="text-sm text-taupe">
              The WhatsApp test uses Meta&apos;s own &quot;hello_world&quot;
              sample. WhatsApp only delivers it to a number that has a WhatsApp
              account.
            </p>
          )}
        </Panel>
      ))}
      <Panel
        title="Addresses to give the services"
        description="So each service can report back when a message is delivered, read or refused."
      >
        {https ? (
          <Facts
            items={[
              ["Twilio status reports", `${appUrl}/api/messages/twilio`],
              ["WhatsApp webhook", `${appUrl}/api/messages/whatsapp`],
              [
                "WhatsApp verify token",
                "The value of WHATSAPP_VERIFY_TOKEN (type the same words in Meta's webhook form)",
              ],
              ["WhatsApp webhook field", "messages"],
            ]}
          />
        ) : (
          <p className="text-[0.9375rem]">
            These need the store&apos;s public https address, so they appear
            here on the live store. Twilio reports are sent automatically with
            each text message; for WhatsApp, the address goes in Meta&apos;s app
            settings.
          </p>
        )}
      </Panel>
      <Panel
        title="WhatsApp templates to submit to Meta"
        description="WhatsApp only lets a business start a conversation with a template Meta approved. Submit these in WhatsApp Manager, category Utility, in each language, with these exact names."
      >
        <div className="flex flex-col gap-5">
          {Object.values(whatsappTemplates).map((template) => (
            <div key={template.name} className="flex flex-col gap-2">
              <p className="font-medium">
                <bdi dir="ltr">{template.name}</bdi>
              </p>
              <dl className="grid grid-cols-[5rem_1fr] gap-x-4 gap-y-1.5 text-[0.9375rem]">
                {(
                  [
                    ["en", "English", "ltr"],
                    ["ar", "Arabic", "rtl"],
                    ["he", "Hebrew", "rtl"],
                  ] as const
                ).map(([code, label, dir]) => (
                  <div key={code} className="contents">
                    <dt className="text-taupe">{label}</dt>
                    <dd dir={dir} className="text-start">
                      {template.text[code]}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="text-sm text-taupe">
                Blanks:{" "}
                {template.blanks.map((b, i) => `{{${i + 1}}} ${b}`).join(", ")}.
              </p>
            </div>
          ))}
        </div>
        <p className="text-sm text-taupe">
          Until a template is approved, WhatsApp refuses that message and the
          log shows it as failed; the email still goes.
        </p>
      </Panel>
    </>
  );
}
