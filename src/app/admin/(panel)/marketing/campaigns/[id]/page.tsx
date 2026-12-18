import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  cancelCampaignAction,
  sendCampaignAction,
} from "@/app/admin/actions/messages";
import { AdminForm } from "@/components/admin/forms";
import { CampaignForm } from "@/components/admin/MessageForms";
import {
  Facts,
  NoAccess,
  PageHeader,
  Panel,
  Pill,
  dateTime,
} from "@/components/admin/ui";
import { getDb } from "@/db";
import { audience, campaignDetail, channelNames } from "@/lib/admin/messages";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";
import { campaignStatus } from "../status";

export const metadata: Metadata = { title: "Campaign" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function CampaignPage({
  params,
}: PageProps<"/admin/marketing/campaigns/[id]">) {
  const member = await requireStaff();
  if (!can(member, "marketing.manage")) return <NoAccess what="campaigns" />;
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const db = await getDb();
  const detail = await campaignDetail(db, id);
  if (!detail) notFound();
  const { campaign, counts } = detail;
  const [label, tone] = campaignStatus[campaign.status] ?? [
    campaign.status,
    "neutral",
  ];
  const draft = campaign.status === "draft";
  const reach = draft ? (await audience(db, campaign.channel)).length : 0;
  const channel = channelNames[campaign.channel];
  const delivered =
    (counts.sent ?? 0) + (counts.delivered ?? 0) + (counts.read ?? 0);
  return (
    <>
      <PageHeader
        title={campaign.name}
        back={{ href: "/admin/marketing/campaigns", label: "All campaigns" }}
        actions={<Pill tone={tone}>{label}</Pill>}
      />
      {draft ? (
        <>
          <Panel title="The campaign">
            <CampaignForm
              id={campaign.id}
              initial={{
                name: campaign.name,
                channel: campaign.channel,
                content: campaign.content,
              }}
            />
          </Panel>
          <Panel
            title="Send"
            description={
              reach > 0
                ? `${reach} ${reach === 1 ? "person has" : "people have"} agreed to marketing by ${channel}. Each gets it in their own language; anyone who withdraws before their turn is skipped.`
                : `Nobody has agreed to marketing by ${channel} yet, so there is no one to send it to.`
            }
          >
            <p className="text-sm text-taupe">
              Israeli law asks marketing messages to say they are advertising
              (the word &quot;פרסומת&quot; at the start) and to name the sender;
              other countries have their own rules. A lawyer can confirm what
              applies to your markets.
            </p>
            {reach > 0 && (
              <AdminForm
                action={sendCampaignAction.bind(null, campaign.id)}
                submit={`Send to ${reach} ${reach === 1 ? "person" : "people"}`}
                confirm={`Send "${campaign.name}" by ${channel} to ${reach} ${reach === 1 ? "person" : "people"} now? It cannot be called back once it goes.`}
              />
            )}
            <AdminForm
              action={cancelCampaignAction.bind(null, campaign.id)}
              submit="Delete the draft"
              variant="outline"
              confirm="Stop this draft? It will stay in the list as stopped."
            />
          </Panel>
        </>
      ) : (
        <>
          <Panel title="How it went">
            <Facts
              items={[
                ["Channel", channel],
                [
                  "Sent",
                  campaign.sentAt ? dateTime.format(campaign.sentAt) : "—",
                ],
                ["People", String(campaign.audienceSize ?? 0)],
                ["Handed to the service", String(delivered)],
                [
                  "Delivered or read",
                  String((counts.delivered ?? 0) + (counts.read ?? 0)),
                ],
                [
                  "Waiting",
                  String((counts.queued ?? 0) + (counts.sending ?? 0)),
                ],
                ["Failed", String(counts.failed ?? 0)],
                [
                  "Not sent (consent withdrawn or stopped)",
                  String(counts.cancelled ?? 0),
                ],
              ]}
            />
            <Link
              href={`/admin/messages?template=campaign`}
              className="w-fit text-sm underline decoration-line underline-offset-4 hover:decoration-onyx"
            >
              See the messages in the log
            </Link>
            {campaign.status === "sending" && (
              <AdminForm
                action={cancelCampaignAction.bind(null, campaign.id)}
                submit="Stop sending"
                variant="outline"
                confirm="Stop the messages not sent yet? Those already sent cannot be called back."
              />
            )}
          </Panel>
        </>
      )}
    </>
  );
}
