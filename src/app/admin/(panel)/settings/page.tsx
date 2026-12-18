import { analyticsConfig } from "@/lib/analytics/config";
import type { Metadata } from "next";
import Link from "next/link";
import { brandAction } from "@/app/admin/actions/settings";
import { AdminForm, Input } from "@/components/admin/forms";
import {
  Facts,
  NoAccess,
  PageHeader,
  Panel,
  Pill,
  countryName,
  dateOnly,
  table,
} from "@/components/admin/ui";
import { buttonClasses } from "@/components/ui/Button";
import { getDb } from "@/db";
import { providerName } from "@/lib/admin/format";
import { storeFacts } from "@/lib/admin/settings";
import {
  channelNames,
  channelStatus,
  type ChannelStatus,
} from "@/lib/admin/messages";
import { paymentMode, providerStates } from "@/lib/payments/registry";
import { carrierStates, shippingMode } from "@/lib/shipping/registry";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";
import { getBrandName } from "@/lib/store-settings";

export const metadata: Metadata = { title: "Other settings" };

function channelText(channel: ChannelStatus): string {
  switch (channel.state) {
    case "connected":
      return `Connected (${channel.service})`;
    case "local":
      return "Local outbox (testing on this computer)";
    case "missing":
      return `Keys missing: ${channel.missing.join(", ")}`;
    default:
      return "Not connected";
  }
}

function analyticsText(id: string | null, mode: "local" | "live") {
  if (!id) return "Not connected";
  return mode === "live"
    ? `Connected (${id}), after each visitor agrees`
    : `Set (${id}), but this copy only writes events to the browser console`;
}

export default async function SettingsPage() {
  const member = await requireStaff();
  const messaging = channelStatus();
  const tools = analyticsConfig();
  if (!can(member, "settings.store")) return <NoAccess what="store settings" />;
  const db = await getDb();
  const [brand, facts, providers, carriers] = await Promise.all([
    getBrandName(),
    storeFacts(db),
    providerStates(db, paymentMode()),
    carrierStates(db, shippingMode()),
  ]);
  const offered = providers.filter((p) => p.enabled && p.configured);
  const connected = carriers.filter(
    (c) => c.capabilities.booking === "api" && c.enabled && c.configured,
  );
  return (
    <>
      <PageHeader
        title="Other settings"
        description="The store's name and what it runs on."
      />
      <div className="grid gap-6 2xl:grid-cols-2">
        <Panel
          title="Store name"
          description="Shown in the shop's header, page titles, emails and order papers."
        >
          <AdminForm action={brandAction} submit="Save name">
            <Input
              label="Name"
              name="name"
              defaultValue={brand}
              maxLength={40}
              className="max-w-sm"
            />
          </AdminForm>
        </Panel>
        <Panel title="Languages">
          <Facts
            items={[
              [
                "English",
                "Left to right; the shop falls back to English text when a translation is missing.",
              ],
              ["Arabic", "Right to left."],
              ["Hebrew", "Right to left."],
            ]}
          />
          <p className="text-sm text-taupe">
            Each piece and category has its text in all three; the shop&apos;s
            own wording is in the code&apos;s dictionaries.
          </p>
        </Panel>
        <Panel
          title="Currencies"
          description="Prices are set per currency on each piece; amounts without their own price are converted from ILS at the latest rate."
          actions={
            <Link href="/admin/settings/currencies" className={table.link}>
              Currencies and rates
            </Link>
          }
        >
          <ul className="flex flex-col gap-2 text-[0.9375rem]">
            {facts.currencies.map((currency) => {
              const rate = facts.rates.find(
                (row) => row.quote === currency.code,
              );
              return (
                <li
                  key={currency.code}
                  className="flex flex-wrap items-center gap-2"
                >
                  {currency.code}
                  {currency.isBase ? (
                    <Pill tone="sapphire">Base</Pill>
                  ) : currency.isActive ? (
                    <Pill tone="emerald">Offered</Pill>
                  ) : (
                    <Pill>Not offered</Pill>
                  )}
                  {!currency.isBase && (
                    <span className="text-sm text-taupe">
                      {rate
                        ? `1 ${currency.code} = ${(1 / Number(rate.rate)).toFixed(4)} ${rate.base}, ${dateOnly.format(rate.validFrom)}`
                        : "No rate"}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="text-sm text-taupe">
            {facts.countries.shipping} of {facts.countries.all} countries can
            receive deliveries; delivery zones are on the{" "}
            <Link href="/admin/settings/shipping" className={table.link}>
              Shipping
            </Link>{" "}
            page.
          </p>
        </Panel>
        <Panel
          title="Tax"
          description="Rules per country, tax documents and customs papers are on the Tax page. The store applies the rates entered there; it does not claim they are right for any country."
          actions={
            <Link href="/admin/settings/tax" className={table.link}>
              Tax settings
            </Link>
          }
        >
          {facts.taxRules.length === 0 ? (
            <p className="text-sm text-taupe">
              No tax rules yet, so checkout charges no tax.
            </p>
          ) : (
            <ul className="flex flex-col gap-2 text-[0.9375rem]">
              {facts.taxRules.map((rule, index) => (
                <li key={index} className="flex flex-wrap items-center gap-2">
                  {rule.country ? countryName(rule.country) : "Market rule"}:{" "}
                  {rule.name.en ?? "Tax"} {rule.rateBps / 100}%
                  {rule.isActive ? (
                    <Pill tone="emerald">Charged</Pill>
                  ) : (
                    <Pill>Off</Pill>
                  )}
                  {!rule.reviewedAt && <Pill tone="topaz">Not checked</Pill>}
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel
          title="Messages"
          actions={
            can(member, "settings.messages") ? (
              <Link
                href="/admin/settings/messages"
                className={buttonClasses("outline", "sm")}
              >
                Message settings
              </Link>
            ) : null
          }
        >
          <Facts
            items={messaging.map((channel) => [
              channelNames[channel.channel],
              channelText(channel),
            ])}
          />
        </Panel>
        <Panel title="Connections">
          <Facts
            items={[
              [
                "Payments",
                offered.length
                  ? `${offered.map((p) => providerName(p.code)).join(", ")} (${paymentMode()} mode)`
                  : `None offered yet (${paymentMode()} mode)`,
              ],
              [
                "Carriers",
                connected.length
                  ? `${connected.map((c) => c.capabilities.name).join(", ")} (${shippingMode()} mode)`
                  : `None connected yet (${shippingMode()} mode)`,
              ],
              ...messaging.map(
                (channel) =>
                  [channelNames[channel.channel], channelText(channel)] as [
                    string,
                    string,
                  ],
              ),
              ["Google Analytics", analyticsText(tools.ga4, tools.mode)],
              ["Meta Pixel", analyticsText(tools.metaPixel, tools.mode)],
            ]}
          />
          <p className="text-sm text-taupe">
            Keys for every connection live in the server settings, never in the
            panel or the shop&apos;s pages.
          </p>
        </Panel>
      </div>
    </>
  );
}
