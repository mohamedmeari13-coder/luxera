import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CopyLink } from "@/components/account/CopyLink";
import { getDb } from "@/db";
import { intlLocale, isLocale } from "@/i18n/config";
import { fill, getDictionary, type Dictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import { privatePage } from "@/lib/auth/page-meta";
import { requireCustomer } from "@/lib/auth/session";
import { env } from "@/lib/env";
import { convertDown } from "@/lib/marketing/discounts";
import {
  pointsHistory,
  referralCodeFor,
  referralCounts,
} from "@/lib/marketing/loyalty";
import {
  loyaltySettings,
  pointsValueBase,
} from "@/lib/marketing/loyalty-settings";
import { baseCurrency, minorUnits } from "@/lib/money/currencies";
import { formatMoney } from "@/lib/money/format";
import { getDisplayCurrency } from "@/lib/preferences";
import * as s from "@/db/schema";
import { eq } from "drizzle-orm";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/account/rewards">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return privatePage(getDictionary(locale).rewards.title);
}

function reasonText(
  t: Dictionary["rewards"],
  reason: string,
  number: string | null,
): string {
  const n = { number: `⁦${number ?? ""}⁩` };
  switch (reason) {
    case "order_earned":
      return fill(t.reasonOrderEarned, n);
    case "order_spent":
      return fill(t.reasonOrderSpent, n);
    case "spend_returned":
      return fill(t.reasonSpendReturned, n);
    case "refund_reversed":
      return fill(t.reasonRefundReversed, n);
    case "referral_reward":
      return t.reasonReferralReward;
    case "referral_welcome":
      return t.reasonReferralWelcome;
    default:
      return t.reasonStaffAdjustment;
  }
}

/** The customer's points: balance, what they are worth, the history, and their invite link. */
export default async function RewardsPage({
  params,
}: PageProps<"/[locale]/account/rewards">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { customer } = await requireCustomer(
    locale,
    localizePath(locale, "/account/rewards"),
  );
  const t = getDictionary(locale).rewards;
  const db = await getDb();
  const settings = await loyaltySettings(db);
  const heading = (
    <header className="flex flex-col gap-4">
      <h1 className="font-display text-4xl text-onyx md:text-5xl">{t.title}</h1>
      <p className="text-[0.9375rem] text-onyx/85">
        {settings.enabled ? t.intro : t.programOff}
      </p>
    </header>
  );
  const [profile] = await db
    .select({ balance: s.customerProfiles.loyaltyPoints })
    .from(s.customerProfiles)
    .where(eq(s.customerProfiles.userId, customer.id));
  const balance = profile?.balance ?? 0;
  const [history, currency] = await Promise.all([
    pointsHistory(db, customer.id, 50),
    getDisplayCurrency(),
  ]);
  if (!settings.enabled && !settings.referralsEnabled && history.length === 0)
    return <div className="flex max-w-xl flex-col gap-12">{heading}</div>;
  const worth =
    (await convertDown(
      db,
      pointsValueBase(balance, settings),
      baseCurrency,
      currency,
    )) ?? pointsValueBase(balance, settings);
  const shown =
    worth === pointsValueBase(balance, settings) ? baseCurrency : currency;
  const number = new Intl.NumberFormat(intlLocale[locale]);
  const oneUnit = formatMoney(
    10 ** minorUnits[baseCurrency],
    baseCurrency,
    locale,
  );
  const invite = settings.referralsEnabled
    ? {
        url: `${env().APP_URL.replace(/\/+$/, "")}/${locale}?ref=${await referralCodeFor(db, customer.id)}`,
        counts: await referralCounts(db, customer.id),
      }
    : null;
  return (
    <div className="flex max-w-xl flex-col gap-12">
      {heading}
      <section
        aria-labelledby="balance-title"
        className="flex flex-col gap-3 border-t border-line pt-8"
      >
        <h2 id="balance-title" className="font-display text-2xl text-onyx">
          {t.balanceTitle}
        </h2>
        <p className="font-display text-5xl tabular-nums text-onyx">
          {number.format(balance)}
        </p>
        {balance > 0 && (
          <p className="text-[0.9375rem] text-onyx/85">
            {fill(t.worth, { amount: formatMoney(worth, shown, locale) })}
          </p>
        )}
        {settings.enabled && (
          <p className="text-sm text-taupe">
            {fill(t.howEarn, {
              points: number.format(settings.pointsPerUnit),
              amount: oneUnit,
            })}
          </p>
        )}
      </section>
      {invite && (
        <section
          aria-labelledby="invite-title"
          className="flex flex-col gap-4 border-t border-line pt-8"
        >
          <h2 id="invite-title" className="font-display text-2xl text-onyx">
            {t.referTitle}
          </h2>
          <p className="text-[0.9375rem] text-onyx/85">
            {fill(t.referBody, {
              referrer: number.format(settings.referrerPoints),
              referee: number.format(settings.refereePoints),
            })}
          </p>
          <CopyLink
            url={invite.url}
            label={t.referLink}
            copyLabel={t.referCopy}
            copiedLabel={t.referCopied}
          />
          <p className="text-sm text-taupe">
            {fill(t.referCounts, {
              joined: number.format(invite.counts.joined),
              ordered: number.format(invite.counts.ordered),
            })}
          </p>
        </section>
      )}
      <section
        aria-labelledby="history-title"
        className="flex flex-col gap-4 border-t border-line pt-8"
      >
        <h2 id="history-title" className="font-display text-2xl text-onyx">
          {t.historyTitle}
        </h2>
        {history.length === 0 ? (
          <p className="text-[0.9375rem] text-onyx/85">{t.historyEmpty}</p>
        ) : (
          <ul className="flex flex-col">
            {history.map((entry) => (
              <li
                key={entry.id}
                className="flex items-baseline justify-between gap-4 border-b border-line py-3 last:border-b-0"
              >
                <span className="min-w-0 text-[0.9375rem] text-onyx">
                  {reasonText(t, entry.reason, entry.orderNumber)}
                  {entry.reason === "staff_adjustment" && entry.note && (
                    <span className="block text-sm text-taupe">
                      {entry.note}
                    </span>
                  )}
                  <span className="block text-sm text-taupe">
                    {new Intl.DateTimeFormat(intlLocale[locale], {
                      dateStyle: "medium",
                    }).format(entry.createdAt)}
                  </span>
                </span>
                <span className="shrink-0 tabular-nums text-onyx" dir="ltr">
                  {entry.points > 0 ? "+" : "−"}
                  {number.format(Math.abs(entry.points))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
