import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  deleteTaxRuleAction,
  reviewTaxRuleAction,
  switchTaxRuleAction,
} from "@/app/admin/actions/tax";
import { AdminForm } from "@/components/admin/forms";
import { TaxRuleForm } from "@/components/admin/TaxRuleForm";
import {
  Facts,
  NoAccess,
  PageHeader,
  Panel,
  Pill,
  countryName,
  dateTime,
} from "@/components/admin/ui";
import { getDb } from "@/db";
import { ruleUsed, taxRule } from "@/lib/admin/tax";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";
import { rateLabel } from "@/lib/tax/engine";
import { rulePlaces } from "../../places";

export const metadata: Metadata = { title: "Tax rule" };

const isUuid = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export default async function TaxRulePage({
  params,
}: PageProps<"/admin/settings/tax/rules/[id]">) {
  const member = await requireStaff();
  if (!can(member, "settings.tax")) return <NoAccess what="tax settings" />;
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const db = await getDb();
  const [found, places, used] = await Promise.all([
    taxRule(db, id),
    rulePlaces(db),
    ruleUsed(db, id),
  ]);
  if (!found) notFound();
  const { rule, reviewer } = found;
  const place = rule.countryCode
    ? countryName(rule.countryCode)
    : `market ${rule.marketCode}`;
  return (
    <>
      <PageHeader
        title={`${rule.name.en ?? "Tax"} ${rateLabel(rule.rateBps)}, ${place}`}
        back={{ href: "/admin/settings/tax", label: "Tax" }}
        actions={
          rule.isActive ? (
            <Pill tone="emerald">Switched on</Pill>
          ) : (
            <Pill>Switched off</Pill>
          )
        }
      />
      <div className="grid gap-6 2xl:grid-cols-[2fr_1fr]">
        <Panel
          title="The rule"
          description={
            used
              ? "Orders were taxed with this rule, so its place, rate and start stay as they were. When the law changes, give it an end date and add a new rule from that day."
              : "Changing the place, rate, scheme or dates switches the rule off and clears its check."
          }
        >
          <TaxRuleForm rule={rule} places={places} used={used} />
        </Panel>
        <div className="flex flex-col gap-6">
          <Panel
            title="Check and switch on"
            description="The store does not know the law. Record the check only after the rate and scheme were confirmed for this country, for instance with your accountant."
          >
            <Facts
              items={[
                [
                  "Checked",
                  rule.reviewedAt
                    ? `${dateTime.format(rule.reviewedAt)}${reviewer ? ` by ${reviewer}` : ""}`
                    : "Not yet",
                ],
                ["Charged", rule.isActive ? "Yes, at checkout" : "No"],
              ]}
            />
            {!rule.reviewedAt && (
              <AdminForm
                action={reviewTaxRuleAction.bind(null, rule.id)}
                submit="Record the check"
                variant="outline"
                confirm={`This records under your name that ${rateLabel(rule.rateBps)} was confirmed as the correct rate for ${place}.`}
              />
            )}
            <AdminForm
              action={switchTaxRuleAction.bind(null, rule.id, !rule.isActive)}
              submit={rule.isActive ? "Switch off" : "Switch on"}
              variant={rule.isActive ? "outline" : "solid"}
              confirm={
                rule.isActive
                  ? "Checkout stops charging this tax straight away."
                  : `Checkout charges ${rateLabel(rule.rateBps)} for ${place} from now on.`
              }
            />
          </Panel>
          {!rule.isActive && !used && (
            <Panel title="Delete">
              <AdminForm
                action={deleteTaxRuleAction.bind(null, rule.id)}
                submit="Delete rule"
                variant="outline"
                confirm="The rule is removed. No order used it."
              />
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}
