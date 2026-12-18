import { and, asc, desc, eq, gte, isNotNull, lt, ne, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { auditStaff } from "@/lib/audit";
import { morningKeys } from "@/lib/invoicing/keys";
import { paymentMode } from "@/lib/payments/registry";
import type { TaxClass, TaxScheme } from "@/lib/tax/engine";
import {
  BUSINESS_KEY,
  INVOICING_KEY,
  businessSchema,
  taxSettings,
  writeSetting,
  type BusinessDetails,
} from "@/lib/tax/settings";

/*
 * Tax settings in the panel. A rule is the owner's (and their accountant's) decision: it starts off,
 * it can be switched on only once someone has recorded that they checked it against the current law,
 * and changing what it charges switches it off again until it is checked anew.
 */

export class TaxRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TaxRefused";
  }
}

export const schemeNames: Record<TaxScheme, string> = {
  domestic: "VAT on sales in the country",
  eu_oss: "EU One-Stop Shop (OSS)",
  eu_ioss: "EU import scheme (IOSS), up to EUR 150",
  uk_low_value: "UK VAT on parcels up to GBP 135",
  export_zero: "Zero-rated export",
  other: "Other",
};

export const classNames: Record<TaxClass, string> = {
  standard: "Standard",
  reduced: "Reduced",
  zero: "Zero rate",
};

export async function taxRuleList(db: Database) {
  return db
    .select({
      rule: s.taxRules,
      reviewer: s.users.name,
    })
    .from(s.taxRules)
    .leftJoin(s.users, eq(s.users.id, s.taxRules.reviewedByUserId))
    .orderBy(
      asc(s.taxRules.countryCode),
      asc(s.taxRules.marketCode),
      asc(s.taxRules.taxClass),
      desc(s.taxRules.validFrom),
    );
}

export async function taxRule(db: Database, id: string) {
  const [row] = await db
    .select({ rule: s.taxRules, reviewer: s.users.name })
    .from(s.taxRules)
    .leftJoin(s.users, eq(s.users.id, s.taxRules.reviewedByUserId))
    .where(eq(s.taxRules.id, id));
  return row ?? null;
}

export type TaxRuleInput = {
  scope: { country: string } | { market: string };
  taxClass: TaxClass;
  rateBps: number;
  scheme: TaxScheme;
  name: { en: string; ar: string; he: string };
  appliesToShipping: boolean;
  validFrom: string;
  validTo: string | null;
  notes: string | null;
};

/** Whether a rule (or an order's tax) uses this rule: then it is kept, not deleted. */
export async function ruleUsed(db: Database, id: string): Promise<boolean> {
  const [row] = await db
    .select({ id: s.orders.id })
    .from(s.orders)
    .where(
      sql`${s.orders.taxBreakdown} @> ${JSON.stringify([{ ruleId: id }])}::jsonb`,
    )
    .limit(1);
  return Boolean(row);
}

async function checkScope(db: Database, input: TaxRuleInput): Promise<void> {
  if ("country" in input.scope) {
    const [country] = await db
      .select({ code: s.countries.code })
      .from(s.countries)
      .where(eq(s.countries.code, input.scope.country));
    if (!country) throw new TaxRefused("Choose a country.");
  } else {
    const [market] = await db
      .select({ code: s.markets.code })
      .from(s.markets)
      .where(eq(s.markets.code, input.scope.market));
    if (!market) throw new TaxRefused("Choose a market.");
  }
  if (
    !Number.isInteger(input.rateBps) ||
    input.rateBps < 0 ||
    input.rateBps > 10000
  )
    throw new TaxRefused("The rate is a percentage from 0 to 100.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.validFrom))
    throw new TaxRefused("Choose the date the rate starts.");
  if (input.validTo && input.validTo <= input.validFrom)
    throw new TaxRefused("The end date must come after the start date.");
  if (!input.name.en.trim())
    throw new TaxRefused("Give the rule a name in English (for example VAT).");
}

const charged = (rule: typeof s.taxRules.$inferSelect) => ({
  country: rule.countryCode,
  market: rule.marketCode,
  taxClass: rule.taxClass,
  rateBps: rule.rateBps,
  scheme: rule.scheme,
  appliesToShipping: rule.appliesToShipping,
  validFrom: rule.validFrom,
  validTo: rule.validTo,
});

/**
 * Creates a rule (off, not checked) or changes one. Changing what a rule charges, or where and when,
 * switches it off and clears its check; a rule already used by orders keeps its rate and dates
 * (add a new rule from the date the law changes instead).
 */
export async function saveTaxRule(
  db: Database,
  id: string | null,
  input: TaxRuleInput,
  actorUserId: string,
): Promise<string> {
  await checkScope(db, input);
  const values = {
    countryCode: "country" in input.scope ? input.scope.country : null,
    marketCode: "market" in input.scope ? input.scope.market : null,
    region: null,
    taxClass: input.taxClass,
    rateBps: input.rateBps,
    scheme: input.scheme,
    name: {
      en: input.name.en.trim(),
      ...(input.name.ar.trim() && { ar: input.name.ar.trim() }),
      ...(input.name.he.trim() && { he: input.name.he.trim() }),
    },
    appliesToShipping: input.appliesToShipping,
    validFrom: input.validFrom,
    validTo: input.validTo,
    notes: input.notes,
  };
  if (!id) {
    const [created] = await db
      .insert(s.taxRules)
      .values({ ...values, isActive: false })
      .returning();
    await auditStaff(db, {
      action: "tax_rule.created",
      actorUserId,
      entityType: "tax_rule",
      entityId: created!.id,
      after: charged(created!),
    });
    return created!.id;
  }
  const [before] = await db
    .select()
    .from(s.taxRules)
    .where(eq(s.taxRules.id, id));
  if (!before) throw new TaxRefused("This rule no longer exists.");
  const changed =
    JSON.stringify(charged(before)) !==
    JSON.stringify(charged({ ...before, ...values }));
  if (changed && (await ruleUsed(db, id))) {
    const onlyEnd =
      JSON.stringify({ ...charged(before), validTo: null }) ===
      JSON.stringify({ ...charged({ ...before, ...values }), validTo: null });
    if (!onlyEnd)
      throw new TaxRefused(
        "Orders were taxed with this rule, so its rate, place and start stay as they were. To change the rate, give this rule an end date and add a new rule from that date.",
      );
  }
  const [after] = await db
    .update(s.taxRules)
    .set({
      ...values,
      ...(changed && {
        isActive: false,
        reviewedAt: null,
        reviewedByUserId: null,
      }),
      updatedAt: new Date(),
    })
    .where(eq(s.taxRules.id, id))
    .returning();
  await auditStaff(db, {
    action: "tax_rule.changed",
    actorUserId,
    entityType: "tax_rule",
    entityId: id,
    before: { ...charged(before), active: before.isActive },
    after: { ...charged(after!), active: after!.isActive },
  });
  return changed
    ? "Saved. What it charges changed, so it is switched off until it is checked again."
    : "Saved.";
}

/** Records that someone checked the rule against the current law (with the accountant). */
export async function reviewTaxRule(
  db: Database,
  id: string,
  actorUserId: string,
): Promise<void> {
  const [rule] = await db
    .update(s.taxRules)
    .set({
      reviewedAt: new Date(),
      reviewedByUserId: actorUserId,
      updatedAt: new Date(),
    })
    .where(eq(s.taxRules.id, id))
    .returning();
  if (!rule) throw new TaxRefused("This rule no longer exists.");
  await auditStaff(db, {
    action: "tax_rule.reviewed",
    actorUserId,
    entityType: "tax_rule",
    entityId: id,
    after: charged(rule),
  });
}

export async function setTaxRuleActive(
  db: Database,
  id: string,
  active: boolean,
  actorUserId: string,
): Promise<void> {
  const [rule] = await db
    .select()
    .from(s.taxRules)
    .where(eq(s.taxRules.id, id));
  if (!rule) throw new TaxRefused("This rule no longer exists.");
  if (active && !rule.reviewedAt)
    throw new TaxRefused(
      "Record that the rate was checked against the current law before switching it on.",
    );
  if (active) {
    const [twin] = await db
      .select({ id: s.taxRules.id })
      .from(s.taxRules)
      .where(
        and(
          ne(s.taxRules.id, id),
          eq(s.taxRules.isActive, true),
          eq(s.taxRules.taxClass, rule.taxClass),
          eq(s.taxRules.validFrom, rule.validFrom),
          rule.countryCode
            ? eq(s.taxRules.countryCode, rule.countryCode)
            : and(
                sql`${s.taxRules.countryCode} IS NULL`,
                eq(s.taxRules.marketCode, rule.marketCode ?? ""),
              ),
        ),
      );
    if (twin)
      throw new TaxRefused(
        "Another rule for the same place, class and start date is on. Switch that one off first.",
      );
  }
  await db
    .update(s.taxRules)
    .set({ isActive: active, updatedAt: new Date() })
    .where(eq(s.taxRules.id, id));
  await auditStaff(db, {
    action: active ? "tax_rule.switched_on" : "tax_rule.switched_off",
    actorUserId,
    entityType: "tax_rule",
    entityId: id,
    after: charged(rule),
  });
}

export async function deleteTaxRule(
  db: Database,
  id: string,
  actorUserId: string,
): Promise<void> {
  const [rule] = await db
    .select()
    .from(s.taxRules)
    .where(eq(s.taxRules.id, id));
  if (!rule) return;
  if (rule.isActive)
    throw new TaxRefused("Switch the rule off before deleting it.");
  if (await ruleUsed(db, id))
    throw new TaxRefused(
      "Orders were taxed with this rule, so it is kept. Give it an end date instead.",
    );
  await db.delete(s.taxRules).where(eq(s.taxRules.id, id));
  await auditStaff(db, {
    action: "tax_rule.deleted",
    actorUserId,
    entityType: "tax_rule",
    entityId: id,
    before: charged(rule),
  });
}

export async function marketList(db: Database) {
  return db.select().from(s.markets).orderBy(asc(s.markets.sort));
}

export async function setPricesIncludeTax(
  db: Database,
  market: string,
  include: boolean,
  actorUserId: string,
): Promise<void> {
  const [row] = await db
    .update(s.markets)
    .set({ pricesIncludeTax: include, updatedAt: new Date() })
    .where(eq(s.markets.code, market))
    .returning();
  if (!row) throw new TaxRefused("Unknown market.");
  await auditStaff(db, {
    action: "market.prices_include_tax",
    actorUserId,
    entityType: "market",
    entityId: market,
    after: { pricesIncludeTax: include },
  });
}

export async function saveBusiness(
  db: Database,
  raw: Record<string, unknown>,
  actorUserId: string,
): Promise<{ ok: true } | { ok: false; fields: Record<string, string> }> {
  const parsed = businessSchema.safeParse(raw);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "");
      if (key && !fields[key]) fields[key] = issue.message;
    }
    return { ok: false, fields };
  }
  const { business: before } = await taxSettings(db);
  await writeSetting(db, BUSINESS_KEY, parsed.data, actorUserId);
  await auditStaff(db, {
    action: "settings.business",
    actorUserId,
    entityType: "setting",
    entityId: BUSINESS_KEY,
    before: before ?? undefined,
    after: parsed.data,
  });
  return { ok: true };
}

/** Switching tax documents on needs the business details and Morning's keys for this mode. */
export async function setInvoicing(
  db: Database,
  enabled: boolean,
  actorUserId: string,
): Promise<void> {
  const { business, invoicing } = await taxSettings(db);
  if (enabled) {
    if (!business) throw new TaxRefused("Fill in the business details first.");
    const { missing } = morningKeys(paymentMode());
    if (missing.length)
      throw new TaxRefused(
        `Morning's keys are not on the server yet (${missing.join(", ")}). They are added to the server's settings, never in the panel.`,
      );
  }
  const value = {
    enabled,
    since: enabled
      ? invoicing.enabled
        ? invoicing.since
        : new Date().toISOString()
      : null,
  };
  await writeSetting(db, INVOICING_KEY, value, actorUserId);
  await auditStaff(db, {
    action: enabled ? "invoicing.switched_on" : "invoicing.switched_off",
    actorUserId,
    entityType: "setting",
    entityId: INVOICING_KEY,
    after: value,
  });
}

export type TaxReportRow = {
  month: string;
  country: string;
  scheme: string;
  currency: string;
  orders: number;
  salesMinor: number;
  taxMinor: number;
  refundedMinor: number;
};

/**
 * Paid orders by month (Israel time), delivery country, tax scheme and currency: what was sold, the
 * tax in it and what was refunded since. Test-mode payments are left out. For the accountant: the
 * store does not file returns.
 */
export async function taxReport(
  db: Database,
  from: Date,
  to: Date,
  mode: "test" | "live",
): Promise<TaxReportRow[]> {
  const orders = await db
    .select({
      id: s.orders.id,
      paidAt: s.orders.paidAt,
      currency: s.orders.currencyCode,
      total: s.orders.totalMinor,
      tax: s.orders.taxMinor,
      breakdown: s.orders.taxBreakdown,
      address: s.orders.shippingAddress,
      // "orders"."id" written out: in a select list drizzle leaves the table off a column.
      refunded: sql<number>`coalesce((SELECT sum(p.refunded_minor) FROM ${s.payments} p WHERE p.order_id = "orders"."id"), 0)::int`,
    })
    .from(s.orders)
    .where(
      and(
        isNotNull(s.orders.paidAt),
        gte(s.orders.paidAt, from),
        lt(s.orders.paidAt, to),
        sql`EXISTS (SELECT 1 FROM ${s.payments} p WHERE p.order_id = ${s.orders.id} AND p.captured_minor > 0 AND p.environment = ${mode})`,
      ),
    )
    .orderBy(asc(s.orders.paidAt));
  const month = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
  });
  const rows = new Map<string, TaxReportRow>();
  for (const order of orders) {
    const parts = order.breakdown ?? [];
    const scheme =
      parts.length === 0
        ? "none"
        : [...new Set(parts.map((part) => part.scheme ?? "other"))].join("+");
    const key = [
      month.format(order.paidAt!),
      order.address?.countryCode ?? "??",
      scheme,
      order.currency,
    ].join("|");
    const row = rows.get(key) ?? {
      month: month.format(order.paidAt!),
      country: order.address?.countryCode ?? "??",
      scheme,
      currency: order.currency,
      orders: 0,
      salesMinor: 0,
      taxMinor: 0,
      refundedMinor: 0,
    };
    row.orders += 1;
    row.salesMinor += order.total;
    row.taxMinor += order.tax;
    row.refundedMinor += order.refunded;
    rows.set(key, row);
  }
  return [...rows.values()];
}

/** "2026-12" → the month in Israel time, as [start, end). Anything else: the current month. */
export function reportMonths(
  fromText: string | undefined,
  toText: string | undefined,
  now = new Date(),
): { from: Date; to: Date; fromMonth: string; toMonth: string } {
  const current = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
  }).format(now);
  const valid = (value: string | undefined) =>
    value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : null;
  let fromMonth = valid(fromText) ?? current;
  let toMonth = valid(toText) ?? fromMonth;
  if (toMonth < fromMonth) [fromMonth, toMonth] = [toMonth, fromMonth];
  const start = (month: string) => {
    const [y, m] = month.split("-").map(Number) as [number, number];
    // Midnight in Israel: 22:00 or 21:00 UTC the day before; take the later and correct by offset.
    const guess = new Date(Date.UTC(y, m - 1, 1));
    const offset =
      Number(
        new Intl.DateTimeFormat("en-US", {
          timeZone: "Asia/Jerusalem",
          hour: "2-digit",
          hourCycle: "h23",
        }).format(guess),
      ) * 3_600_000;
    return new Date(guess.getTime() - offset);
  };
  const [ty, tm] = toMonth.split("-").map(Number) as [number, number];
  const after =
    tm === 12 ? `${ty + 1}-01` : `${ty}-${String(tm + 1).padStart(2, "0")}`;
  return { from: start(fromMonth), to: start(after), fromMonth, toMonth };
}

export type { BusinessDetails };
