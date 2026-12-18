import type { Metadata } from "next";
import Link from "next/link";
import { providerAction } from "@/app/admin/actions/settings";
import { AdminForm, Check, Input } from "@/components/admin/forms";
import { NoAccess, PageHeader, Panel, Pill } from "@/components/admin/ui";
import { getDb } from "@/db";
import type { ProviderEnvironment } from "@/db/schema/_shared";
import { providerName } from "@/lib/admin/format";
import { cn } from "@/lib/cn";
import { env } from "@/lib/env";
import { providerCapabilities } from "@/lib/payments/capabilities";
import { paymentMode, providerStates } from "@/lib/payments/registry";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Payments" };

const methodWords: Record<string, string> = {
  card: "Cards",
  bit: "Bit",
  apple_pay: "Apple Pay",
  google_pay: "Google Pay",
  paypal: "PayPal account",
};

/** Israeli card processors offer instalments (tashlumim); the others do not. */
const instalments = new Set(["payplus", "cardcom", "tranzila", "grow"]);

export default async function PaymentSettingsPage({
  searchParams,
}: PageProps<"/admin/settings/payments">) {
  const member = await requireStaff();
  if (!can(member, "settings.payments"))
    return <NoAccess what="payment settings" />;
  const running = paymentMode();
  const asked = (await searchParams).mode;
  const mode: ProviderEnvironment =
    asked === "live" || asked === "test" ? asked : running;
  const states = await providerStates(await getDb(), mode);
  const appUrl = env().APP_URL;
  return (
    <>
      <PageHeader
        title="Payments"
        description="Which payment providers customers can use, for which currencies. Keys are never typed here: they go in the server settings, and this page shows only which ones are missing."
      />
      <div className="flex flex-col gap-3">
        <p className="text-[0.9375rem]">
          This server takes{" "}
          {running === "test" ? (
            <strong className="font-medium">test payments</strong>
          ) : (
            <strong className="font-medium">real payments</strong>
          )}
          . Test and live settings are kept apart.
        </p>
        <nav aria-label="Mode" className="flex gap-1">
          {(["test", "live"] as const).map((key) => (
            <Link
              key={key}
              href={`/admin/settings/payments?mode=${key}`}
              aria-current={key === mode ? "page" : undefined}
              className={cn(
                "rounded-full px-3 py-1 text-sm",
                key === mode
                  ? "bg-onyx text-pearl"
                  : "text-taupe hover:bg-sand/60 hover:text-onyx",
              )}
            >
              {key === "test" ? "Test settings" : "Live settings"}
            </Link>
          ))}
        </nav>
      </div>
      <div className="grid gap-6 2xl:grid-cols-2">
        {states.map((state) => {
          const capable = providerCapabilities[state.code];
          return (
            <Panel
              key={state.code}
              title={providerName(state.code)}
              actions={
                state.enabled && state.configured ? (
                  <Pill tone="emerald">Offered to customers</Pill>
                ) : state.enabled ? (
                  <Pill tone="topaz">On, keys missing</Pill>
                ) : state.configured ? (
                  <Pill>Keys ready, switched off</Pill>
                ) : (
                  <Pill>Awaiting keys</Pill>
                )
              }
            >
              {!state.configured && (
                <p className="text-sm text-taupe">
                  Missing in the server settings for {mode}:{" "}
                  <span className="break-all">
                    {[...state.missing, ...state.problems].join(", ")}
                  </span>
                </p>
              )}
              <AdminForm
                action={providerAction.bind(null, state.code, mode)}
                submit="Save"
                className="flex flex-col gap-4"
              >
                <Check
                  name="enabled"
                  label="Offer it to customers"
                  defaultChecked={state.enabled}
                />
                <fieldset className="flex flex-col gap-2">
                  <legend className="mb-1 text-sm font-medium">
                    Currencies
                  </legend>
                  <div className="flex flex-wrap gap-x-5 gap-y-2">
                    {capable.currencies.map((currency) => (
                      <Check
                        key={currency}
                        name="currency"
                        value={currency}
                        label={currency}
                        defaultChecked={state.currencies.includes(currency)}
                      />
                    ))}
                  </div>
                </fieldset>
                <fieldset className="flex flex-col gap-2">
                  <legend className="mb-1 text-sm font-medium">
                    Ways to pay
                  </legend>
                  <div className="flex flex-wrap gap-x-5 gap-y-2">
                    {capable.methods.map((method) => (
                      <Check
                        key={method}
                        name="method"
                        value={method}
                        label={methodWords[method] ?? method}
                        defaultChecked={state.methods.includes(method)}
                      />
                    ))}
                  </div>
                  <p className="text-sm text-taupe">
                    Tick only what the account with {providerName(state.code)}{" "}
                    has switched on: customers are shown these.
                  </p>
                </fieldset>
                {instalments.has(state.code) ? (
                  <Input
                    label="Most instalments"
                    name="installments"
                    inputMode="numeric"
                    defaultValue={String(state.maxInstallments)}
                    hint="1 means a single payment."
                    className="w-40"
                  />
                ) : (
                  <input type="hidden" name="installments" value="1" />
                )}
              </AdminForm>
              <dl className="grid gap-1 border-t border-line pt-4 text-sm">
                <dt className="text-taupe">Refunds</dt>
                <dd>
                  {capable.refundsByApi
                    ? "Sent from the order page."
                    : `Made in ${providerName(state.code)}'s own back office, then marked done on the order page.`}
                </dd>
                <dt className="mt-2 text-taupe">
                  Notification address to give {providerName(state.code)}
                </dt>
                <dd className="break-all" dir="ltr">
                  {appUrl}/api/payments/{state.code}/webhook
                </dd>
              </dl>
            </Panel>
          );
        })}
      </div>
    </>
  );
}
