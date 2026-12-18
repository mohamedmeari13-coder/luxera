import type { Metadata } from "next";
import Link from "next/link";
import {
  businessAction,
  invoicingAction,
  pricesIncludeTaxAction,
} from "@/app/admin/actions/tax";
import { AdminForm, Input, Select } from "@/components/admin/forms";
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
import { getDb } from "@/db";
import * as s from "@/db/schema";
import {
  classNames,
  marketList,
  schemeNames,
  taxRuleList,
} from "@/lib/admin/tax";
import { cn } from "@/lib/cn";
import { morningKeys } from "@/lib/invoicing/keys";
import { paymentMode } from "@/lib/payments/registry";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";
import { rateLabel, storeDay } from "@/lib/tax/engine";
import { taxSettings } from "@/lib/tax/settings";
import { asc } from "drizzle-orm";

export const metadata: Metadata = { title: "Tax" };

export default async function TaxSettingsPage() {
  const member = await requireStaff();
  if (!can(member, "settings.tax")) return <NoAccess what="tax settings" />;
  const db = await getDb();
  const [{ business, invoicing }, rules, markets, countries] =
    await Promise.all([
      taxSettings(db),
      taxRuleList(db),
      marketList(db),
      db
        .select({ code: s.countries.code })
        .from(s.countries)
        .orderBy(asc(s.countries.code)),
    ]);
  const mode = paymentMode();
  const keys = morningKeys(mode);
  const today = storeDay(new Date());
  const countryOptions = countries
    .map((row) => ({ value: row.code, label: countryName(row.code) }))
    .sort((a, b) => a.label.localeCompare(b.label));

  return (
    <>
      <PageHeader
        title="Tax"
        description="The tax checkout charges, the business on tax documents, and the papers for parcels abroad. The store applies the rules written here; it does not know the law. Each rate is checked with your accountant before it is switched on."
        actions={
          <Link href="/admin/settings/tax/report" className={table.link}>
            Tax report
          </Link>
        }
      />

      <Panel
        id="rules"
        title="Tax rules"
        description="A rule for a country is used before a rule for its market. A new rule starts switched off; it can be switched on once someone records that the rate was checked. With no rule switched on for a country, checkout charges no tax there."
        actions={
          <Link href="/admin/settings/tax/rules/new" className={table.link}>
            Add a rule
          </Link>
        }
      >
        {rules.length === 0 ? (
          <p className="text-[0.9375rem] text-taupe">
            No rules yet, so no tax is charged anywhere. Add the rates your
            accountant confirms, starting with VAT in Israel.
          </p>
        ) : (
          <div className={table.wrap}>
            <table className={table.table}>
              <thead className={table.head}>
                <tr>
                  <th className={table.th}>Where</th>
                  <th className={table.th}>Rule</th>
                  <th className={cn(table.th, "text-right")}>Rate</th>
                  <th className={table.th}>From</th>
                  <th className={table.th}>State</th>
                </tr>
              </thead>
              <tbody>
                {rules.map(({ rule, reviewer }) => {
                  const ended = rule.validTo !== null && rule.validTo <= today;
                  const future = rule.validFrom > today;
                  return (
                    <tr key={rule.id} className={table.row}>
                      <td className={table.td}>
                        {rule.countryCode
                          ? countryName(rule.countryCode)
                          : `Market ${rule.marketCode}`}
                      </td>
                      <td className={table.td}>
                        <Link
                          href={`/admin/settings/tax/rules/${rule.id}`}
                          className={table.link}
                        >
                          {rule.name.en ?? "Tax"}
                        </Link>
                        <span className="block text-sm text-taupe">
                          {classNames[rule.taxClass]} goods,{" "}
                          {schemeNames[rule.scheme].charAt(0).toLowerCase() +
                            schemeNames[rule.scheme].slice(1)}
                          {rule.appliesToShipping ? ", delivery too" : ""}
                        </span>
                      </td>
                      <td className={table.num}>{rateLabel(rule.rateBps)}</td>
                      <td className={cn(table.td, "whitespace-nowrap")}>
                        {rule.validFrom}
                        {rule.validTo && (
                          <span className="block text-sm text-taupe">
                            until {rule.validTo}
                          </span>
                        )}
                      </td>
                      <td className={table.td}>
                        <span className="flex flex-wrap gap-1.5">
                          {rule.isActive ? (
                            ended ? (
                              <Pill>Ended</Pill>
                            ) : future ? (
                              <Pill tone="sapphire">Starts later</Pill>
                            ) : (
                              <Pill tone="emerald">Charged</Pill>
                            )
                          ) : (
                            <Pill>Off</Pill>
                          )}
                          {rule.reviewedAt ? (
                            <Pill tone="sapphire">
                              Checked {dateOnly.format(rule.reviewedAt)}
                              {reviewer ? ` by ${reviewer}` : ""}
                            </Pill>
                          ) : (
                            <Pill tone="topaz">Not checked</Pill>
                          )}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <div className="grid gap-6 2xl:grid-cols-2">
        <Panel
          id="business"
          title="The business"
          description="As it appears on tax documents and customs papers."
          actions={
            business ? (
              <Pill tone="emerald">Complete</Pill>
            ) : (
              <Pill tone="topaz">Needed for tax documents</Pill>
            )
          }
        >
          <AdminForm
            action={businessAction}
            submit="Save business details"
            className="flex flex-col gap-4"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Registered name"
                name="legalName"
                defaultValue={business?.legalName ?? ""}
                maxLength={120}
                className="sm:col-span-2"
              />
              <Select
                label="Kind of dealer"
                name="dealer"
                defaultValue={
                  business && !business.vatRegistered ? "exempt" : "registered"
                }
                options={[
                  {
                    value: "registered",
                    label: "VAT-registered (osek murshe or company)",
                  },
                  {
                    value: "exempt",
                    label: "VAT-exempt (osek patur): receipts, no VAT",
                  },
                ]}
              />
              <Input
                label="Tax number"
                name="taxId"
                defaultValue={business?.taxId ?? ""}
                hint="Dealer or company number"
                maxLength={20}
                dir="ltr"
              />
              <Input
                label="Street address"
                name="line1"
                defaultValue={business?.line1 ?? ""}
                maxLength={120}
                className="sm:col-span-2"
              />
              <Input
                label="City"
                name="city"
                defaultValue={business?.city ?? ""}
                maxLength={80}
              />
              <Input
                label="Postal code"
                name="postalCode"
                defaultValue={business?.postalCode ?? ""}
                maxLength={20}
                dir="ltr"
              />
              <Select
                label="Country"
                name="countryCode"
                defaultValue={business?.countryCode ?? "IL"}
                options={countryOptions}
              />
              <span aria-hidden className="hidden sm:block" />
              <Input
                label="EU IOSS number (optional)"
                name="iossNumber"
                defaultValue={business?.iossNumber ?? ""}
                hint="For collecting EU VAT on parcels up to EUR 150"
                maxLength={12}
                dir="ltr"
              />
              <Input
                label="UK VAT number (optional)"
                name="ukVatNumber"
                defaultValue={business?.ukVatNumber ?? ""}
                hint="For collecting UK VAT on parcels up to GBP 135"
                maxLength={14}
                dir="ltr"
              />
            </div>
          </AdminForm>
        </Panel>

        <div className="flex flex-col gap-6">
          <Panel
            id="documents"
            title="Tax documents"
            description="Israeli tax invoices must come from registered invoicing software, so the store does not number its own. It asks Morning (Green Invoice) for each document."
            actions={
              invoicing.enabled ? (
                <Pill tone="emerald">On</Pill>
              ) : keys.keys ? (
                <Pill>Off</Pill>
              ) : (
                <Pill tone="topaz">Awaiting keys</Pill>
              )
            }
          >
            <Facts
              items={[
                [
                  "When",
                  "An invoice (or a receipt for an exempt dealer) when an order's payment is confirmed, and a credit invoice after each refund. Staff can issue one by hand from the order.",
                ],
                [
                  "Language",
                  "Hebrew or English: Morning does not write Arabic, so Arabic orders delivered in Israel get Hebrew, and others English.",
                ],
                [
                  "Mode",
                  `This server takes payments in ${mode} mode, so documents go to Morning's ${mode === "test" ? "sandbox (test documents, no email to customers)" : "live account"}.`,
                ],
                ...(invoicing.since
                  ? ([
                      ["On since", dateOnly.format(new Date(invoicing.since))],
                    ] as Array<[string, string]>)
                  : []),
              ]}
            />
            {!keys.keys && (
              <p className="text-sm text-taupe">
                Missing in the server settings for {mode}:{" "}
                <span className="break-all" dir="ltr">
                  {keys.missing.join(", ")}
                </span>
                . The keys are an API key made in your Morning account. The
                connection is written from Morning&apos;s published API and has
                not yet been tried against Morning&apos;s sandbox.
              </p>
            )}
            <AdminForm
              action={invoicingAction.bind(null, !invoicing.enabled)}
              submit={
                invoicing.enabled
                  ? "Switch tax documents off"
                  : "Switch tax documents on"
              }
              variant="outline"
              confirm={
                invoicing.enabled
                  ? "Orders paid from now on will not get a tax document automatically."
                  : "Each order paid from now on will get its tax document from Morning."
              }
            />
          </Panel>

          <Panel
            id="markets"
            title="Shelf prices"
            description="Whether the prices on the pieces already include tax. Where they do, the tax is shown inside the total; where they don't, it is added at checkout."
          >
            <ul className="flex flex-col border border-line">
              {markets.map((market) => (
                <li
                  key={market.code}
                  className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-3 last:border-b-0"
                >
                  <span className="flex flex-col">
                    <span className="font-medium">
                      {market.name.en ?? market.code}
                    </span>
                    <span className="text-sm text-taupe">
                      {market.pricesIncludeTax
                        ? "Prices include tax"
                        : "Tax added at checkout"}
                    </span>
                  </span>
                  <AdminForm
                    action={pricesIncludeTaxAction.bind(
                      null,
                      market.code,
                      !market.pricesIncludeTax,
                    )}
                    submit={
                      market.pricesIncludeTax
                        ? "Add tax on top instead"
                        : "Include tax in prices"
                    }
                    variant="outline"
                    inline
                  />
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      </div>

      <Panel
        id="customs"
        title="Parcels abroad"
        description="What goes on the customs papers, and who pays import duties."
      >
        <Facts
          items={[
            [
              "Per piece",
              "The customs tariff number (HS code) and the country it was made in are set on each piece's page.",
            ],
            [
              "Per order",
              "A commercial invoice for customs prints from the order page, with the declared value of the pieces and the tax numbers above.",
            ],
            [
              "Import duties",
              "Chosen per delivery method on the Shipping page: the customer pays on delivery (DAP), or the store pays (DDP, store-priced methods only). Checkout tells the customer which.",
            ],
            [
              "Duty estimates",
              "Not shown: no duty calculation service is connected, and the store does not guess.",
            ],
          ]}
        />
      </Panel>
    </>
  );
}
