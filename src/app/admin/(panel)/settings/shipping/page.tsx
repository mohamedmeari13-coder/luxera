import type { Metadata } from "next";
import Link from "next/link";
import {
  boxAction,
  carrierAction,
  methodAction,
  originAction,
  zoneAction,
} from "@/app/admin/actions/settings";
import { AdminForm, Check, Input, Select } from "@/components/admin/forms";
import {
  NoAccess,
  PageHeader,
  Panel,
  Pill,
  countryName,
} from "@/components/admin/ui";
import { getDb } from "@/db";
import * as s from "@/db/schema";
import type { ProviderEnvironment } from "@/db/schema/_shared";
import { money } from "@/lib/admin/format";
import { moneyInput } from "@/lib/admin/parse";
import { deliveryZones } from "@/lib/admin/settings";
import { cn } from "@/lib/cn";
import { env } from "@/lib/env";
import {
  carrierCapabilities,
  isCarrierCode,
} from "@/lib/shipping/capabilities";
import {
  originProblems,
  type StoreOrigin,
  type StoreBox,
} from "@/lib/shipping/core";
import { carrierStates, shippingMode } from "@/lib/shipping/registry";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";
import { inArray } from "drizzle-orm";

export const metadata: Metadata = { title: "Shipping" };

const kindWords = {
  standard: "Standard",
  express: "Express",
  pickup: "Pickup point",
} as const;

export default async function ShippingSettingsPage({
  searchParams,
}: PageProps<"/admin/settings/shipping">) {
  const member = await requireStaff();
  if (!can(member, "settings.shipping"))
    return <NoAccess what="shipping settings" />;
  const running = shippingMode();
  const asked = (await searchParams).mode;
  const mode: ProviderEnvironment =
    asked === "live" || asked === "test" ? asked : running;
  const db = await getDb();
  const [states, zones, saved] = await Promise.all([
    carrierStates(db, mode),
    deliveryZones(db),
    db
      .select({ key: s.systemSettings.key, value: s.systemSettings.value })
      .from(s.systemSettings)
      .where(
        inArray(s.systemSettings.key, ["shipping.origin", "shipping.box"]),
      ),
  ]);
  const origin = (saved.find((row) => row.key === "shipping.origin")?.value ??
    null) as Partial<StoreOrigin> | null;
  const box = (saved.find((row) => row.key === "shipping.box")?.value ??
    null) as Partial<StoreBox> | null;
  const originGaps = originProblems(origin ?? {});
  const appUrl = env().APP_URL;
  return (
    <>
      <PageHeader
        title="Shipping"
        description="Carriers, where parcels leave from, and the delivery prices customers see. Carrier keys go in the server settings; this page shows only which are missing."
      />
      <div className="flex flex-col gap-3">
        <p className="text-[0.9375rem]">
          This server books parcels in{" "}
          <strong className="font-medium">{running} mode</strong>. Test and live
          settings are kept apart.
        </p>
        <nav aria-label="Mode" className="flex gap-1">
          {(["test", "live"] as const).map((key) => (
            <Link
              key={key}
              href={`/admin/settings/shipping?mode=${key}`}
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
      <Panel title="Carriers">
        <ul className="flex flex-col border border-line">
          {states.map((state) => {
            const c = state.capabilities;
            const needsKeys = c.booking === "api";
            return (
              <li
                key={state.code}
                className="flex flex-col gap-2 border-b border-line p-4 last:border-b-0"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="flex flex-wrap items-center gap-2 font-medium">
                    {c.name}
                    <Pill>
                      {c.reach === "israel" ? "Within Israel" : "International"}
                    </Pill>
                    {state.enabled ? (
                      <Pill tone="emerald">On</Pill>
                    ) : (
                      <Pill>Off</Pill>
                    )}
                    {needsKeys && !state.configured && (
                      <Pill tone="topaz">Awaiting keys</Pill>
                    )}
                  </span>
                  <AdminForm
                    action={carrierAction.bind(
                      null,
                      state.code,
                      mode,
                      !state.enabled,
                    )}
                    submit={state.enabled ? "Switch off" : "Switch on"}
                    variant="outline"
                    inline
                  />
                </div>
                <p className="text-sm text-taupe">
                  {needsKeys
                    ? [
                        c.rates ? "live prices at checkout" : null,
                        c.labels ? "labels from the order page" : null,
                        c.tracking ? "tracking" : null,
                        c.cancellation ? "label cancelling" : null,
                        c.returns ? "return labels" : null,
                      ]
                        .filter(Boolean)
                        .join(", ")
                        .replace(/^./, (x) => x.toUpperCase()) + "."
                    : c.note}
                </p>
                {needsKeys && !state.configured && (
                  <p className="text-sm text-taupe">
                    Missing in the server settings for {mode}:{" "}
                    <span className="break-all">
                      {[...state.missing, ...state.problems].join(", ")}
                    </span>
                  </p>
                )}
                {c.webhooks && (
                  <p className="text-sm text-taupe">
                    Tracking notification address:{" "}
                    <span className="break-all" dir="ltr">
                      {appUrl}/api/shipping/{state.code}/webhook
                    </span>
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </Panel>
      <div className="grid gap-6 2xl:grid-cols-2">
        <Panel
          title="Where parcels leave from"
          description="Printed as the sender on labels and on the order papers."
          actions={
            originGaps.length === 0 ? (
              <Pill tone="emerald">Complete</Pill>
            ) : (
              <Pill tone="topaz">Needed for labels</Pill>
            )
          }
        >
          <AdminForm
            action={originAction}
            submit="Save address"
            className="flex flex-col gap-4"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Sender name"
                name="name"
                defaultValue={origin?.name ?? ""}
                maxLength={80}
              />
              <Input
                label="Company (optional)"
                name="company"
                defaultValue={origin?.company ?? ""}
                maxLength={80}
              />
              <Input
                label="Phone"
                name="phone"
                dir="ltr"
                inputMode="tel"
                defaultValue={origin?.phone ?? ""}
                hint="International form, for example +97231234567."
              />
              <Input
                label="Email (optional)"
                name="email"
                type="email"
                dir="ltr"
                defaultValue={origin?.email ?? ""}
              />
              <Input
                label="Street and number"
                name="line1"
                defaultValue={origin?.line1 ?? ""}
                maxLength={120}
              />
              <Input
                label="More (optional)"
                name="line2"
                defaultValue={origin?.line2 ?? ""}
                maxLength={120}
              />
              <Input
                label="City"
                name="city"
                defaultValue={origin?.city ?? ""}
                maxLength={80}
              />
              <Input
                label="Region (optional)"
                name="region"
                defaultValue={origin?.region ?? ""}
                maxLength={80}
              />
              <Input
                label="Postcode (optional)"
                name="postalCode"
                defaultValue={origin?.postalCode ?? ""}
                maxLength={20}
              />
              <Input
                label="Country code"
                name="countryCode"
                defaultValue={origin?.countryCode ?? "IL"}
                maxLength={2}
                hint="Two letters, IL for Israel."
              />
            </div>
          </AdminForm>
        </Panel>
        <Panel
          title="Usual box"
          description="Used to weigh and measure parcels for carrier prices and labels: the empty box with its packing."
        >
          <AdminForm
            action={boxAction}
            submit="Save box"
            className="flex flex-col gap-4"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Length (mm)"
                name="lengthMm"
                inputMode="numeric"
                defaultValue={box?.lengthMm?.toString() ?? ""}
              />
              <Input
                label="Width (mm)"
                name="widthMm"
                inputMode="numeric"
                defaultValue={box?.widthMm?.toString() ?? ""}
              />
              <Input
                label="Height (mm)"
                name="heightMm"
                inputMode="numeric"
                defaultValue={box?.heightMm?.toString() ?? ""}
              />
              <Input
                label="Weight empty (g)"
                name="weightGrams"
                inputMode="numeric"
                defaultValue={box?.weightGrams?.toString() ?? ""}
              />
            </div>
          </AdminForm>
        </Panel>
      </div>
      <Panel
        title="Delivery prices"
        description="What customers are offered at checkout, by zone. The store's own rates are shown as they are set here; carrier prices come from the carrier at checkout and are never invented."
      >
        <div className="flex flex-col gap-6">
          {zones.map((zone) => (
            <section
              key={zone.id}
              className="flex flex-col gap-3 border border-line p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <h3 className="flex flex-wrap items-center gap-2 text-lg">
                    {zone.name.en ?? zone.code}
                    {zone.isActive ? (
                      <Pill tone="emerald">On</Pill>
                    ) : (
                      <Pill>Off</Pill>
                    )}
                  </h3>
                  <p className="text-sm text-taupe">
                    {zone.countries.length === 0
                      ? "No countries"
                      : zone.countries.length > 12
                        ? `${zone.countries.length} countries`
                        : zone.countries.map(countryName).join(", ")}
                  </p>
                </div>
                <AdminForm
                  action={zoneAction.bind(null, zone.id, !zone.isActive)}
                  submit={zone.isActive ? "Switch zone off" : "Switch zone on"}
                  variant="outline"
                  inline
                />
              </div>
              {zone.methods.length === 0 ? (
                <p className="text-sm text-taupe">
                  No delivery methods in this zone.
                </p>
              ) : (
                <ul className="flex flex-col gap-4">
                  {zone.methods.map((method) => {
                    const carrier =
                      method.carrierCode && isCarrierCode(method.carrierCode)
                        ? carrierCapabilities[method.carrierCode].name
                        : null;
                    const currency = method.currencyCode ?? "ILS";
                    return (
                      <li
                        key={method.id}
                        className="flex flex-col gap-2 border-t border-line pt-4"
                      >
                        <span className="flex flex-wrap items-center gap-2 font-medium">
                          {method.name.en ?? method.code}
                          <Pill>{kindWords[method.kind]}</Pill>
                          {method.rateSource === "carrier" ? (
                            <Pill tone="sapphire">
                              {carrier ?? "Carrier"} price
                            </Pill>
                          ) : (
                            <Pill>
                              Store rate
                              {carrier ? `, sent with ${carrier}` : ""}
                            </Pill>
                          )}
                          {method.incoterm && <Pill>{method.incoterm}</Pill>}
                        </span>
                        <AdminForm
                          action={methodAction.bind(null, method.id)}
                          submit="Save"
                          inline
                        >
                          {method.rateSource === "manual" && (
                            <>
                              <Input
                                label={`Price (${currency})`}
                                name="price"
                                inputMode="decimal"
                                defaultValue={moneyInput(
                                  method.priceMinor,
                                  currency,
                                )}
                                className="w-32"
                              />
                              <Input
                                label="Free over (optional)"
                                name="freeOver"
                                inputMode="decimal"
                                defaultValue={moneyInput(
                                  method.freeOverMinor,
                                  currency,
                                )}
                                className="w-36"
                              />
                              <Input
                                label="Fewest days"
                                name="minDays"
                                inputMode="numeric"
                                defaultValue={
                                  method.minDeliveryDays?.toString() ?? ""
                                }
                                className="w-28"
                              />
                              <Input
                                label="Most days"
                                name="maxDays"
                                inputMode="numeric"
                                defaultValue={
                                  method.maxDeliveryDays?.toString() ?? ""
                                }
                                className="w-28"
                              />
                              <Select
                                label="Import duties abroad"
                                name="incoterm"
                                defaultValue={method.incoterm ?? "DAP"}
                                options={[
                                  {
                                    value: "DAP",
                                    label: "Customer pays on delivery (DAP)",
                                  },
                                  {
                                    value: "DDP",
                                    label: "Included, the store pays (DDP)",
                                  },
                                ]}
                                className="w-72"
                              />
                            </>
                          )}
                          <Check
                            name="isActive"
                            label="Offered"
                            defaultChecked={method.isActive}
                            className="h-10 items-center"
                          />
                        </AdminForm>
                        {method.rateSource === "manual" &&
                          method.freeOverMinor !== null && (
                            <p className="text-sm text-taupe">
                              Free when the pieces come to{" "}
                              {money(method.freeOverMinor, currency)} or more.
                            </p>
                          )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          ))}
        </div>
      </Panel>
    </>
  );
}
