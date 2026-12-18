import type { Metadata } from "next";
import {
  currencyAction,
  fetchRatesAction,
  manualRateAction,
  ratesFeedAction,
} from "@/app/admin/actions/currencies";
import { AdminForm, Check, Input, Select } from "@/components/admin/forms";
import {
  NoAccess,
  PageHeader,
  Panel,
  Pill,
  dateTime,
  table,
} from "@/components/admin/ui";
import { getDb } from "@/db";
import { currencyOverview, roundingNames } from "@/lib/admin/currencies";
import { cn } from "@/lib/cn";
import { baseCurrency } from "@/lib/money/currencies";
import { BOI_SOURCE } from "@/lib/money/rates-feed";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Currencies" };

const perUnit = (rate: string | number) => (1 / Number(rate)).toFixed(4);

export default async function CurrenciesPage() {
  const member = await requireStaff();
  if (!can(member, "settings.store"))
    return <NoAccess what="the store's currencies" />;
  const { currencies, feed } = await currencyOverview(await getDb());
  return (
    <>
      <PageHeader
        title="Currencies"
        description={`Which currencies customers can shop in, and the exchange rates for pieces without their own price in a currency. Prices are set in ${baseCurrency}; the customer pays the converted amount shown at checkout.`}
      />

      <Panel
        title="Exchange rates from the Bank of Israel"
        description="The Bank of Israel publishes representative rates each business day. Fetching adds them as new rates; rates you enter by hand stay in the history."
        actions={
          feed.auto ? (
            <Pill tone="emerald">Fetched automatically</Pill>
          ) : (
            <Pill>By hand</Pill>
          )
        }
      >
        {feed.lastFetchedAt && (
          <p className="text-sm text-taupe">
            Last asked {dateTime.format(new Date(feed.lastFetchedAt))}:{" "}
            {feed.lastResult}
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          <AdminForm
            action={fetchRatesAction}
            submit="Fetch today's rates"
            inline
          />
          <AdminForm
            action={ratesFeedAction.bind(null, !feed.auto)}
            submit={
              feed.auto ? "Stop fetching automatically" : "Fetch automatically"
            }
            variant="outline"
            inline
          />
        </div>
        <p className="text-sm text-taupe">
          Automatic fetching runs with the server&apos;s background job, at most
          every three hours. Prices already in a customer&apos;s bag are checked
          again at checkout.
        </p>
      </Panel>

      <div className="grid gap-6 xl:grid-cols-2">
        {currencies.map((currency) => (
          <Panel
            key={currency.code}
            title={currency.code}
            actions={
              <span className="flex gap-1.5">
                {currency.isBase && <Pill tone="sapphire">Base</Pill>}
                {currency.isActive ? (
                  <Pill tone="emerald">Offered</Pill>
                ) : (
                  <Pill>Not offered</Pill>
                )}
              </span>
            }
          >
            <AdminForm
              action={currencyAction.bind(null, currency.code)}
              submit="Save"
              inline
            >
              <Select
                label="Converted prices"
                name="rounding"
                defaultValue={currency.rounding}
                options={Object.entries(roundingNames).map(
                  ([value, label]) => ({ value, label }),
                )}
                className="w-64"
              />
              {currency.isBase ? (
                <input type="hidden" name="isActive" value="on" />
              ) : (
                <Check
                  name="isActive"
                  label="Offered in the shop"
                  defaultChecked={currency.isActive}
                  className="h-10 items-center"
                />
              )}
            </AdminForm>
            {!currency.isBase && (
              <>
                <p className="text-[0.9375rem]">
                  {currency.current ? (
                    <>
                      1 {currency.code} ={" "}
                      <span className="tabular-nums">
                        {perUnit(currency.current.rate)}
                      </span>{" "}
                      {baseCurrency}
                      <span className="block text-sm text-taupe">
                        {currency.current.source === BOI_SOURCE
                          ? "Bank of Israel"
                          : currency.current.source === "manual"
                            ? "Entered by hand"
                            : currency.current.source}
                        , since {dateTime.format(currency.current.validFrom)}
                      </span>
                    </>
                  ) : (
                    <span className="text-garnet">
                      No rate: pieces without their own {currency.code} price
                      cannot be bought in {currency.code}.
                    </span>
                  )}
                </p>
                <AdminForm
                  action={manualRateAction.bind(null, currency.code)}
                  submit="Use this rate"
                  variant="outline"
                  inline
                  resetOnDone
                >
                  <Input
                    label={`1 ${currency.code} in ${baseCurrency}`}
                    name="perUnit"
                    inputMode="decimal"
                    placeholder={
                      currency.current ? perUnit(currency.current.rate) : "3.5"
                    }
                    dir="ltr"
                    className="w-40"
                  />
                  <Check
                    name="confirmed"
                    label="The rate is right"
                    hint="Needed when it is far from the current one."
                    className="items-center"
                  />
                </AdminForm>
                {currency.history.length > 1 && (
                  <details className="text-sm">
                    <summary className="cursor-pointer text-taupe hover:text-onyx">
                      Earlier rates
                    </summary>
                    <table className={cn(table.table, "mt-2")}>
                      <tbody>
                        {currency.history.map((rate) => (
                          <tr key={rate.id} className={table.row}>
                            <td className="py-1.5 pe-4">
                              {dateTime.format(rate.validFrom)}
                            </td>
                            <td className="py-1.5 pe-4 tabular-nums">
                              {perUnit(rate.rate)} {baseCurrency}
                            </td>
                            <td className="py-1.5 text-taupe">
                              {rate.source === "manual"
                                ? "By hand"
                                : rate.source}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </details>
                )}
              </>
            )}
          </Panel>
        ))}
      </div>
    </>
  );
}
