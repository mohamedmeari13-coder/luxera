"use client";

import { useState } from "react";
import {
  adjustPointsAction,
  saveBagRemindersAction,
  saveCouponAction,
  saveLoyaltyAction,
  startFlashSaleAction,
} from "@/app/admin/actions/rewards";
import { AdminForm, Check, Input, Select } from "@/components/admin/forms";

export type Scopes = {
  categories: Array<{ id: string; name: string; parentId: string | null }>;
  products: Array<{ id: string; sku: string; title: string; status: string }>;
  markets: Array<{ code: string; name: string }>;
};

const currencies = ["ILS", "EUR", "GBP", "USD"].map((code) => ({
  value: code,
  label: code,
}));

/** Ticks for categories and pieces, in a box that scrolls when the catalogue is long. */
function ScopePicker({
  scopes,
  categoryIds,
  productIds,
  error,
  disabled,
}: {
  scopes: Scopes;
  categoryIds: string[];
  productIds: string[];
  error?: string;
  disabled?: boolean;
}) {
  const [filter, setFilter] = useState("");
  const shown = scopes.products.filter((product) =>
    `${product.title} ${product.sku}`
      .toLowerCase()
      .includes(filter.trim().toLowerCase()),
  );
  return (
    <div className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-2" disabled={disabled}>
        <legend className="mb-2 text-sm font-medium">Categories</legend>
        {scopes.categories.length === 0 ? (
          <p className="text-sm text-taupe">No categories yet.</p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {scopes.categories.map((category) => (
              <Check
                key={category.id}
                name="categoryIds"
                value={category.id}
                label={category.parentId ? `— ${category.name}` : category.name}
                defaultChecked={categoryIds.includes(category.id)}
              />
            ))}
          </div>
        )}
      </fieldset>
      <fieldset className="flex flex-col gap-2" disabled={disabled}>
        <legend className="mb-2 text-sm font-medium">Pieces</legend>
        <Input
          label="Find a piece"
          type="search"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder="Name or SKU"
        />
        <div className="max-h-64 overflow-y-auto border border-stroke p-3">
          {scopes.products.map((product) => (
            <Check
              key={product.id}
              name="productIds"
              value={product.id}
              label={
                <>
                  {product.title}{" "}
                  <span className="text-taupe" dir="ltr">
                    {product.sku}
                  </span>
                  {product.status !== "active" && (
                    <span className="text-taupe"> (not on sale yet)</span>
                  )}
                </>
              }
              defaultChecked={productIds.includes(product.id)}
              className={
                shown.some((p) => p.id === product.id) ? "py-1" : "hidden"
              }
            />
          ))}
          {shown.length === 0 && (
            <p className="text-sm text-taupe">No piece matches.</p>
          )}
        </div>
      </fieldset>
      {error && (
        <p className="text-sm text-garnet" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export type CouponInitial = {
  code: string;
  description: string;
  kind: "percent" | "fixed" | "free_shipping";
  percent: string;
  amount: string;
  currency: string;
  minimum: string;
  maxRedemptions: string;
  maxPerCustomer: string;
  categoryIds: string[];
  productIds: string[];
  excludeSaleItems: boolean;
  marketCodes: string[];
  startsAt: string;
  endsAt: string;
  isActive: boolean;
  used: number;
};

export function CouponForm({
  id,
  initial,
  scopes,
  disabled,
}: {
  id: string | null;
  initial: CouponInitial;
  scopes: Scopes;
  disabled?: boolean;
}) {
  const [kind, setKind] = useState(initial.kind);
  return (
    <AdminForm
      action={saveCouponAction.bind(null, id)}
      submit={id ? "Save code" : "Create code"}
      disabled={disabled}
    >
      {(state) => {
        const v = (key: keyof CouponInitial) =>
          state.values?.[key] ?? String(initial[key] ?? "");
        const e = state.fields ?? {};
        return (
          <div className="flex flex-col gap-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Code"
                name="code"
                dir="ltr"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={32}
                defaultValue={v("code")}
                error={e.code}
                hint={
                  initial.used > 0
                    ? "Used already, so it can't be renamed."
                    : "What customers type. Letters, digits, - or _."
                }
                readOnly={initial.used > 0}
                required
              />
              <Input
                label="Note for staff (optional)"
                name="description"
                maxLength={200}
                defaultValue={v("description")}
                error={e.description}
                hint="For example: Instagram giveaway, March."
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Select
                label="It gives"
                name="kind"
                value={kind}
                onChange={(event) =>
                  setKind(event.target.value as CouponInitial["kind"])
                }
                options={[
                  { value: "percent", label: "Percentage off" },
                  { value: "fixed", label: "Amount off" },
                  { value: "free_shipping", label: "Free delivery" },
                ]}
                error={e.kind}
              />
              {kind === "percent" && (
                <Input
                  label="Percentage off"
                  name="percent"
                  inputMode="decimal"
                  dir="ltr"
                  defaultValue={v("percent")}
                  error={e.percent}
                  hint="15 means 15% off."
                />
              )}
              {kind === "fixed" && (
                <Input
                  label="Amount off"
                  name="amount"
                  inputMode="decimal"
                  dir="ltr"
                  defaultValue={v("amount")}
                  error={e.amount}
                  hint="Never more than the pieces it applies to."
                />
              )}
              <Select
                label="Currency of the amounts"
                name="currency"
                defaultValue={v("currency") || "ILS"}
                options={currencies}
                hint="Converted at today's rate for shoppers paying in another currency."
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Input
                label="Smallest bag (optional)"
                name="minimum"
                inputMode="decimal"
                dir="ltr"
                defaultValue={v("minimum")}
                error={e.minimum}
                hint="The pieces must add up to at least this."
              />
              <Input
                label="Total uses (optional)"
                name="maxRedemptions"
                inputMode="numeric"
                dir="ltr"
                defaultValue={v("maxRedemptions")}
                error={e.maxRedemptions}
                hint="Empty for no limit."
              />
              <Input
                label="Uses per customer"
                name="maxPerCustomer"
                inputMode="numeric"
                dir="ltr"
                defaultValue={v("maxPerCustomer") || "1"}
                error={e.maxPerCustomer}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Starts (Israel time, optional)"
                name="startsAt"
                type="datetime-local"
                defaultValue={v("startsAt")}
                error={e.startsAt}
              />
              <Input
                label="Ends (Israel time, optional)"
                name="endsAt"
                type="datetime-local"
                defaultValue={v("endsAt")}
                error={e.endsAt}
              />
            </div>
            {kind !== "free_shipping" && (
              <details
                className="border-t border-stroke pt-4"
                open={
                  initial.categoryIds.length > 0 ||
                  initial.productIds.length > 0
                }
              >
                <summary className="cursor-pointer text-[0.9375rem] font-medium">
                  Only some pieces (optional)
                </summary>
                <p className="mt-2 text-sm text-taupe">
                  Nothing ticked: the code applies to every piece.
                </p>
                <div className="mt-4">
                  <ScopePicker
                    scopes={scopes}
                    categoryIds={initial.categoryIds}
                    productIds={initial.productIds}
                    disabled={disabled}
                  />
                </div>
              </details>
            )}
            {scopes.markets.length > 1 && (
              <div className="border-t border-stroke pt-4">
                <fieldset className="flex flex-col gap-2" disabled={disabled}>
                  <legend className="mb-2 text-[0.9375rem] font-medium">
                    Only some markets (optional)
                  </legend>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {scopes.markets.map((market) => (
                      <Check
                        key={market.code}
                        name="marketCodes"
                        value={market.code}
                        label={market.name}
                        defaultChecked={initial.marketCodes.includes(
                          market.code,
                        )}
                      />
                    ))}
                  </div>
                </fieldset>
              </div>
            )}
            <div className="flex flex-col gap-3 border-t border-stroke pt-4">
              {kind !== "free_shipping" && (
                <Check
                  name="excludeSaleItems"
                  label="Not on pieces already on sale"
                  defaultChecked={initial.excludeSaleItems}
                />
              )}
              <Check
                name="isActive"
                label="Switched on"
                hint="Customers can use it within its dates. Switch off to stop it at once."
                defaultChecked={initial.isActive}
              />
            </div>
          </div>
        );
      }}
    </AdminForm>
  );
}

export function FlashSaleForm({
  scopes,
  disabled,
}: {
  scopes: Scopes;
  disabled?: boolean;
}) {
  return (
    <AdminForm
      action={startFlashSaleAction}
      submit="Start the sale"
      disabled={disabled}
      confirm="Sale prices will be written on every chosen piece, in every currency. Start?"
    >
      {(state) => {
        const e = state.fields ?? {};
        return (
          <div className="flex flex-col gap-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Name (for staff)"
                name="title"
                maxLength={80}
                defaultValue={state.values?.title}
                error={e.title}
                hint="For example: Mother's Day, 48 hours."
                required
              />
              <Input
                label="Percentage off"
                name="percent"
                inputMode="decimal"
                dir="ltr"
                defaultValue={state.values?.percent}
                error={e.percent}
                hint="Sale prices are rounded down to a whole shekel, euro, pound or dollar."
                required
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Starts (Israel time)"
                name="startsAt"
                type="datetime-local"
                defaultValue={state.values?.startsAt}
                error={e.startsAt}
                hint="Empty: now."
              />
              <Input
                label="Ends (Israel time)"
                name="endsAt"
                type="datetime-local"
                defaultValue={state.values?.endsAt}
                error={e.endsAt}
                hint="Prices go back on their own at this time."
                required
              />
            </div>
            <ScopePicker
              scopes={scopes}
              categoryIds={[]}
              productIds={[]}
              error={e.categoryIds}
              disabled={disabled}
            />
          </div>
        );
      }}
    </AdminForm>
  );
}

export type LoyaltyInitial = {
  enabled: boolean;
  pointsPerUnit: number;
  value: string;
  minRedeem: number;
  maxSharePercent: number;
  referralsEnabled: boolean;
  referrerPoints: number;
  refereePoints: number;
};

export function LoyaltyForm({
  initial,
  disabled,
}: {
  initial: LoyaltyInitial;
  disabled?: boolean;
}) {
  return (
    <AdminForm
      action={saveLoyaltyAction}
      submit="Save points and referrals"
      disabled={disabled}
    >
      {(state) => {
        const e = state.fields ?? {};
        const v = (key: keyof LoyaltyInitial) =>
          state.values?.[key] ?? String(initial[key]);
        return (
          <div className="flex flex-col gap-6">
            <Check
              name="enabled"
              label="Customers earn and spend points"
              hint="Points are earned when an order is paid, on what was paid for the pieces. They are taken back in proportion when money is refunded."
              defaultChecked={initial.enabled}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Points for each ₪1 paid"
                name="pointsPerUnit"
                inputMode="numeric"
                dir="ltr"
                defaultValue={v("pointsPerUnit")}
                error={e.pointsPerUnit}
                hint="Other currencies count at the order's exchange rate."
              />
              <Input
                label="What 100 points are worth (₪)"
                name="value"
                inputMode="decimal"
                dir="ltr"
                defaultValue={v("value")}
                error={e.value}
                hint="5 means 100 points take ₪5 off."
              />
              <Input
                label="Fewest points spent at once"
                name="minRedeem"
                inputMode="numeric"
                dir="ltr"
                defaultValue={v("minRedeem")}
                error={e.minRedeem}
              />
              <Input
                label="Largest share of the pieces points may pay (%)"
                name="maxSharePercent"
                inputMode="numeric"
                dir="ltr"
                defaultValue={v("maxSharePercent")}
                error={e.maxSharePercent}
              />
            </div>
            <div className="flex flex-col gap-4 border-t border-stroke pt-4">
              <Check
                name="referralsEnabled"
                label="Invite a friend"
                hint="Each customer gets a link. When someone creates an account through it and their first order is paid, both receive points."
                defaultChecked={initial.referralsEnabled}
              />
              <div className="grid gap-4 sm:grid-cols-2">
                <Input
                  label="Points for the customer who invited"
                  name="referrerPoints"
                  inputMode="numeric"
                  dir="ltr"
                  defaultValue={v("referrerPoints")}
                  error={e.referrerPoints}
                />
                <Input
                  label="Points for the new customer"
                  name="refereePoints"
                  inputMode="numeric"
                  dir="ltr"
                  defaultValue={v("refereePoints")}
                  error={e.refereePoints}
                />
              </div>
            </div>
          </div>
        );
      }}
    </AdminForm>
  );
}

export function PointsAdjustForm({
  userId,
  disabled,
}: {
  userId: string;
  disabled?: boolean;
}) {
  return (
    <AdminForm
      action={adjustPointsAction.bind(null, userId)}
      submit="Change points"
      variant="outline"
      resetOnDone
      disabled={disabled}
    >
      {(state) => (
        <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
          <Input
            label="Points"
            name="points"
            inputMode="numeric"
            dir="ltr"
            placeholder="50 or -50"
            defaultValue={state.values?.points}
            error={state.fields?.points}
            required
          />
          <Input
            label="Why (the customer sees this)"
            name="note"
            maxLength={200}
            defaultValue={state.values?.note}
            error={state.fields?.note}
            required
          />
        </div>
      )}
    </AdminForm>
  );
}

export function BagRemindersForm({
  initial,
  disabled,
}: {
  initial: { enabled: boolean; delayHours: number };
  disabled?: boolean;
}) {
  return (
    <AdminForm
      action={saveBagRemindersAction}
      submit="Save reminders"
      variant="outline"
      disabled={disabled}
    >
      {(state) => (
        <div className="grid gap-4 sm:grid-cols-[1fr_14rem] sm:items-end">
          <Check
            name="enabled"
            label="Offer a reminder at checkout"
            hint="Shoppers who tick the box get one email if they leave pieces in their bag. Nobody else is emailed."
            defaultChecked={initial.enabled}
          />
          <Input
            label="Send it after (hours)"
            name="delayHours"
            inputMode="numeric"
            dir="ltr"
            defaultValue={
              state.values?.delayHours ?? String(initial.delayHours)
            }
            error={state.fields?.delayHours}
          />
        </div>
      )}
    </AdminForm>
  );
}
