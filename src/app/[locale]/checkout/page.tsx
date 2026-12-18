import { TrackEvent } from "@/components/analytics/Analytics";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { deliverToSavedAddress } from "@/app/actions/checkout";
import { setDisplayCurrency } from "@/app/actions/preferences";
import { AddressLines } from "@/components/account/AddressLines";
import {
  ContactForm,
  CouponForm,
  DeliveryAddressForm,
  MethodForm,
  PointsForm,
  type MethodChoice,
} from "@/components/checkout/CheckoutForms";
import {
  PaymentForm,
  type ProviderChoice,
} from "@/components/checkout/PaymentForm";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { getDb } from "@/db";
import { intlLocale, isLocale, type Locale } from "@/i18n/config";
import { fill, getDictionary, type Dictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import { listAddresses } from "@/lib/account/addresses";
import { privatePage, queryValue } from "@/lib/auth/page-meta";
import { getSession } from "@/lib/auth/session";
import { viewBag } from "@/lib/bag/core";
import { currentBagId } from "@/lib/bag/session";
import {
  bagDiscount,
  bagTax,
  deliveryCountries,
  deliveryOptions,
  quote,
  readDraft,
  type DeliveryOption,
} from "@/lib/checkout/core";
import { publishedPage } from "@/lib/content/pages";
import { env } from "@/lib/env";
import { countryName, countryOptions } from "@/lib/geo/names";
import { currencyName, formatMoney } from "@/lib/money/format";
import { providerNames } from "@/lib/payments/capabilities";
import {
  availableProviders,
  paymentMode,
  providerStates,
} from "@/lib/payments/registry";
import { getDisplayCurrency } from "@/lib/preferences";
import { cn } from "@/lib/cn";
import { checkoutPricer } from "@/lib/shipping/service";
import { storeCountry } from "@/lib/tax/settings";
import { AddedTaxRows, IncludedTax } from "@/components/checkout/TaxRows";
import { bagReminderSettings } from "@/lib/marketing/bag-reminders";
import { convertDown } from "@/lib/marketing/discounts";
import { loyaltySettings } from "@/lib/marketing/loyalty-settings";
import { couponProblemText } from "@/lib/marketing/text";
import { channelsAvailable } from "@/lib/messages/service";
import { baseCurrency } from "@/lib/money/currencies";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/checkout">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return privatePage(getDictionary(locale).checkout.title);
}

const steps = ["contact", "address", "method", "payment"] as const;
type Step = (typeof steps)[number];

export default async function CheckoutPage({
  params,
  searchParams,
}: PageProps<"/[locale]/checkout">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const dict = getDictionary(locale);
  const t = dict.checkout;
  const bagId = await currentBagId();
  if (!bagId) redirect(localizePath(locale, "/bag"));
  const db = await getDb();
  const [display, session] = await Promise.all([
    getDisplayCurrency(),
    getSession(),
  ]);
  const view = await viewBag(db, bagId, locale, display);
  if (view.lines.length === 0) redirect(localizePath(locale, "/bag"));
  const bagHref = localizePath(locale, "/bag");
  const checkoutHref = localizePath(locale, "/checkout");

  if (!view.ready || view.lines.some((line) => line.lowered)) {
    return (
      <Frame title={t.title}>
        <div className="flex max-w-xl flex-col items-start gap-5">
          <Notice tone="topaz" className="self-stretch">
            {t.bagChanged}
          </Notice>
          <ButtonLink href={bagHref} variant="solid">
            {t.editBag}
          </ButtonLink>
        </div>
      </Frame>
    );
  }

  const customer = session?.customer ?? null;
  const draft = await readDraft(db, bagId);
  const offered = channelsAvailable();
  const reminders = await bagReminderSettings(db);
  const open = await deliveryCountries(db);
  const email = customer?.email ?? draft.email;
  const address =
    draft.address && open.includes(draft.address.countryCode)
      ? draft.address
      : null;
  const choice = address
    ? await deliveryOptions(db, address, view, locale, checkoutPricer(db))
    : null;
  const method =
    choice?.options.find((option) => option.id === draft.methodId) ?? null;
  const reached: Step = !email
    ? "contact"
    : !address
      ? "address"
      : !method
        ? "method"
        : "payment";
  const asked = queryValue((await searchParams).edit);
  const current: Step =
    asked &&
    steps.includes(asked as Step) &&
    steps.indexOf(asked as Step) < steps.indexOf(reached) &&
    !(asked === "contact" && customer)
      ? (asked as Step)
      : reached;
  const money = (minor: number) => formatMoney(minor, view.currency, locale);
  const change = (step: Step) => `${checkoutHref}?edit=${step}`;
  const addressText = {
    account: dict.account,
    address: dict.address,
    forms: dict.forms,
  };
  const countries = countryOptions(open, locale);
  const discount = await bagDiscount(
    db,
    view,
    draft,
    { userId: customer?.id ?? null, email },
    method,
  );
  const [tax, home] = address
    ? await Promise.all([
        bagTax(db, view, address.countryCode, method, discount),
        storeCountry(db),
      ])
    : [null, null];
  const totals = quote(view, method, tax, discount);
  const rewardsText = dict.rewards;
  const loyalty = await loyaltySettings(db);
  const pointsOffer =
    customer &&
    loyalty.enabled &&
    (discount.points.balance >= Math.max(1, loyalty.minRedeem) ||
      discount.points.used > 0)
      ? {
          per100: await convertDown(
            db,
            loyalty.valuePer100Minor,
            baseCurrency,
            view.currency,
          ),
        }
      : null;
  // Duties: said in the summary as soon as delivery is chosen, whenever the parcel crosses a border.
  const dutyNotes: string[] = [];
  if (address && method && home && address.countryCode !== home) {
    const country = countryName(address.countryCode, locale);
    if (method.incoterm === "DDP") dutyNotes.push(t.dutiesPaidByUs);
    else {
      dutyNotes.push(fill(t.dutiesOnDelivery, { country }));
      if (tax?.overLimit)
        dutyNotes.push(
          fill(t.importTaxAtBorder, {
            limit: formatMoney(
              tax.overLimit.maxMinor,
              tax.overLimit.currency,
              locale,
            ),
          }),
        );
    }
  }

  const contact: ReactNode =
    current === "contact" ? (
      <div className="flex flex-col gap-5">
        <ContactForm
          locale={locale}
          email={email ?? ""}
          reminder={draft.reminder}
          labels={{
            email: dict.forms.emailLabel,
            hint: t.contactHint,
            continue: t.continue,
            reminder:
              offered.email && reminders.enabled
                ? dict.messages.reminderLabel
                : null,
            reminderHint: dict.messages.reminderHint,
          }}
        />
        <p className="text-sm text-taupe">
          {t.signInPrompt}{" "}
          <Link
            href={`${localizePath(locale, "/account/sign-in")}?next=${encodeURIComponent(checkoutHref)}`}
            className="text-onyx underline decoration-gold-ink underline-offset-4"
          >
            {dict.account.signInLink}
          </Link>
        </p>
      </div>
    ) : (
      <p className="text-[0.9375rem] text-onyx/85">
        <bdi dir="ltr">{email}</bdi>
      </p>
    );

  let addressStep: ReactNode = null;
  if (current === "address") {
    if (open.length === 0)
      addressStep = <Notice tone="topaz">{t.noCountries}</Notice>;
    else {
      const saved = customer ? await listAddresses(db, customer.id) : [];
      const initial =
        draft.address ??
        (customer
          ? { fullName: customer.name, phone: customer.phone ?? undefined }
          : undefined);
      addressStep = (
        <div className="flex flex-col gap-8">
          {saved.length > 0 && (
            <div className="flex flex-col gap-4">
              <h3 className="text-[0.9375rem] font-medium text-onyx">
                {t.yourAddresses}
              </h3>
              <ul className="grid gap-4 sm:grid-cols-2">
                {saved.map((option) => {
                  const deliverable = open.includes(option.countryCode);
                  return (
                    <li
                      key={option.id}
                      className="flex flex-col items-start gap-3 border border-line bg-ivory p-5"
                    >
                      <AddressLines address={option} locale={locale} />
                      {deliverable ? (
                        <form action={deliverToSavedAddress}>
                          <input type="hidden" name="locale" value={locale} />
                          <input
                            type="hidden"
                            name="addressId"
                            value={option.id}
                          />
                          <Button type="submit" variant="outline" size="sm">
                            {t.deliverHere}
                          </Button>
                        </form>
                      ) : (
                        <p className="text-sm text-topaz">
                          {fill(t.countryClosed, {
                            country: countryName(option.countryCode, locale),
                          })}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
              <h3 className="mt-4 text-[0.9375rem] font-medium text-onyx">
                {t.newAddress}
              </h3>
            </div>
          )}
          <DeliveryAddressForm
            locale={locale}
            t={addressText}
            countries={countries}
            initial={initial as Record<string, string | undefined> | undefined}
            canSave={customer !== null}
            updates={{
              options: [
                { value: "", label: dict.messages.updatesNone },
                ...(offered.sms
                  ? [{ value: "sms", label: dict.messages.updatesSms }]
                  : []),
                ...(offered.whatsapp
                  ? [
                      {
                        value: "whatsapp",
                        label: dict.messages.updatesWhatsapp,
                      },
                    ]
                  : []),
              ],
              chosen: draft.updates ?? "",
            }}
            labels={{
              countryHint: t.countryHint,
              saveToBook: t.saveToBook,
              continue: t.continue,
              updates: dict.messages.updatesLabel,
              updatesHint: dict.messages.updatesHint,
            }}
          />
        </div>
      );
    }
  } else if (address)
    addressStep = (
      <div className="flex flex-col gap-2">
        <AddressLines address={address} locale={locale} />
        {draft.updates && address.phone && (
          <p className="text-sm text-taupe">
            {draft.updates === "sms"
              ? dict.messages.updatesSms
              : dict.messages.updatesWhatsapp}
          </p>
        )}
      </div>
    );

  let methodStep: ReactNode = null;
  if (current === "method" && address && choice) {
    const country = countryName(address.countryCode, locale);
    if (choice.options.length > 0) {
      methodStep = (
        <MethodForm
          locale={locale}
          chosen={method?.id ?? null}
          options={choice.options.map((option) =>
            describe(option, dict, locale),
          )}
          labels={{ legend: t.methodTitle, continue: t.continue }}
        />
      );
    } else if (choice.pricedIn) {
      const name = currencyName(choice.pricedIn, locale);
      methodStep = (
        <div className="flex flex-col items-start gap-4">
          <Notice tone="sapphire" className="self-stretch">
            {fill(t.currencyMismatch, { country, currency: name })}
          </Notice>
          <form action={setDisplayCurrency}>
            <input type="hidden" name="currency" value={choice.pricedIn} />
            <Button type="submit" variant="solid">
              {fill(t.switchCurrency, { currency: name })}
            </Button>
          </form>
        </div>
      );
    } else
      methodStep = (
        <Notice tone="topaz">{fill(t.noMethods, { country })}</Notice>
      );
  } else if (method) {
    const chosen = describe(method, dict, locale);
    methodStep = (
      <p className="flex flex-col text-[0.9375rem] text-onyx/85">
        <span className="text-onyx">
          {chosen.name}, {chosen.price}
        </span>
        <span className="text-sm text-taupe">{chosen.detail}</span>
      </p>
    );
  }

  let paymentStep: ReactNode = null;
  if (current === "payment" && address && method && email) {
    const isLocal = env().APP_ENV === "local" || env().APP_ENV === "test";
    const providers = await availableProviders(db, {
      currency: view.currency,
      countryCode: address.countryCode,
      phone: address.phone ?? null,
      customerName: address.fullName,
    });
    const terms = await publishedPage(db, "terms", locale);
    if (providers.length > 0) {
      const list = new Intl.ListFormat(locale, { type: "disjunction" });
      const choices: ProviderChoice[] = providers.map((provider) => ({
        code: provider.code,
        name: providerNames[provider.code],
        methods: list.format(provider.methods.map((m) => t.methods[m])),
        note:
          view.currency === "ILS" &&
          provider.maxInstallments > 1 &&
          provider.code !== "payplus" &&
          provider.code !== "stripe" &&
          provider.code !== "paypal"
            ? fill(t.installmentsOffered, { count: provider.maxInstallments })
            : "",
      }));
      paymentStep = (
        <div className="flex flex-col gap-5">
          {paymentMode() === "test" && (
            <Notice tone="sapphire">{t.testMode}</Notice>
          )}
          <PaymentForm
            locale={locale}
            providers={choices}
            totalMinor={totals.totalMinor}
            labels={{
              legend: t.paymentChoose,
              pay: fill(t.payButton, { amount: money(totals.totalMinor) }),
              secure: t.paymentSecure,
              redirecting: t.redirecting,
              continue: t.continueToPayment,
            }}
          />
          {terms && (
            <p className="text-sm text-taupe">
              {t.agreeTerms.split("{terms}").map((piece, index) =>
                index === 0 ? (
                  piece
                ) : (
                  <span key={index}>
                    <Link
                      href={localizePath(locale, "/policies/terms")}
                      className="text-onyx underline decoration-line underline-offset-4 hover:decoration-gold-ink"
                    >
                      {terms.title}
                    </Link>
                    {piece}
                  </span>
                ),
              )}
            </p>
          )}
        </div>
      );
    } else {
      // Is any provider ready for another currency? Then offer to show prices in it.
      const ready = (await providerStates(db)).filter(
        (state) => state.enabled && state.configured,
      );
      const other = ready
        .flatMap((state) => state.currencies)
        .find((currency) => currency !== view.currency);
      paymentStep =
        ready.length > 0 && other ? (
          <div className="flex flex-col items-start gap-4">
            <Notice tone="sapphire" className="self-stretch">
              {fill(t.paymentCurrency, {
                currency: currencyName(view.currency, locale),
              })}
            </Notice>
            <form action={setDisplayCurrency}>
              <input type="hidden" name="currency" value={other} />
              <Button type="submit" variant="solid">
                {fill(t.switchCurrency, {
                  currency: currencyName(other, locale),
                })}
              </Button>
            </form>
          </div>
        ) : (
          <Notice tone="sapphire">
            {isLocal ? t.paymentNoneLocal : t.paymentSoon}
          </Notice>
        );
    }
  }

  const sections: Array<{
    step: Step;
    title: string;
    body: ReactNode;
    editable: boolean;
  }> = [
    {
      step: "contact",
      title: t.contactTitle,
      body: contact,
      editable: !customer,
    },
    {
      step: "address",
      title: t.addressTitle,
      body: addressStep,
      editable: true,
    },
    { step: "method", title: t.methodTitle, body: methodStep, editable: true },
    {
      step: "payment",
      title: t.paymentTitle,
      body: paymentStep,
      editable: false,
    },
  ];

  return (
    <Frame title={t.title}>
      <TrackEvent
        name="begin_checkout"
        once={`checkout-${bagId}`}
        params={{
          currency: view.currency,
          value: totals.subtotalMinor / 100,
          items: view.lines.map((line) => ({
            item_id: line.sku,
            item_name: line.title,
            price: line.lineMinor / line.quantity / 100,
            quantity: line.quantity,
          })),
        }}
      />
      <div className="grid gap-x-16 gap-y-12 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <ol aria-label={t.stepsLabel} className="flex min-w-0 flex-col">
          {sections.map((section, index) => {
            const position = steps.indexOf(section.step);
            const state =
              section.step === current
                ? "current"
                : position < steps.indexOf(reached)
                  ? "done"
                  : "upcoming";
            return (
              <li
                key={section.step}
                aria-current={state === "current" ? "step" : undefined}
                className="border-t border-line py-7 first:border-onyx/80"
              >
                <section
                  aria-labelledby={`step-${section.step}`}
                  className="flex flex-col gap-5"
                >
                  <header className="flex items-baseline justify-between gap-4">
                    <h2
                      id={`step-${section.step}`}
                      className={cn(
                        "flex items-baseline gap-3 font-display text-2xl",
                        state === "upcoming" ? "text-taupe" : "text-onyx",
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "text-base tabular-nums",
                          state === "current" ? "text-gold-ink" : "text-taupe",
                        )}
                      >
                        {index + 1}
                      </span>
                      {section.title}
                    </h2>
                    {state === "done" && section.editable && (
                      <Link
                        href={change(section.step)}
                        className="text-sm text-onyx underline decoration-line underline-offset-4 hover:decoration-gold-ink"
                      >
                        {t.change}
                        <span className="sr-only">: {section.title}</span>
                      </Link>
                    )}
                  </header>
                  {state !== "upcoming" && section.body}
                </section>
              </li>
            );
          })}
        </ol>

        <aside
          aria-labelledby="summary-title"
          className="flex h-fit flex-col gap-5 bg-ivory p-6 lg:sticky lg:top-6"
        >
          <div className="flex items-baseline justify-between gap-4">
            <h2 id="summary-title" className="font-display text-2xl text-onyx">
              {t.summaryTitle}
            </h2>
            <Link
              href={bagHref}
              className="text-sm text-onyx underline decoration-line underline-offset-4 hover:decoration-gold-ink"
            >
              {t.editBag}
            </Link>
          </div>
          <ul className="flex flex-col gap-3 border-b border-line pb-5">
            {view.lines.map((line) => (
              <li
                key={line.id}
                className="flex items-baseline justify-between gap-4 text-[0.9375rem]"
              >
                <span className="min-w-0 text-onyx">
                  {line.title}
                  <span className="text-taupe"> × {line.quantity}</span>
                  {line.options && (
                    <span className="block text-sm text-taupe">
                      {line.options}
                    </span>
                  )}
                </span>
                <span className="tabular-nums text-onyx">
                  {money(line.lineMinor)}
                </span>
              </li>
            ))}
          </ul>
          <dl className="flex flex-col gap-2 text-[0.9375rem]">
            <div className="flex justify-between gap-4">
              <dt className="text-taupe">{dict.bag.subtotal}</dt>
              <dd className="tabular-nums text-onyx">
                {money(totals.subtotalMinor)}
              </dd>
            </div>
            {discount.coupon && discount.coupon.discountMinor > 0 && (
              <div className="flex justify-between gap-4">
                <dt className="text-taupe">
                  {fill(rewardsText.codeLine, {
                    code: `\u2066${discount.coupon.code}\u2069`,
                  })}
                </dt>
                <dd className="tabular-nums text-onyx">
                  <span dir="ltr">−{money(discount.coupon.discountMinor)}</span>
                </dd>
              </div>
            )}
            {discount.points.used > 0 && (
              <div className="flex justify-between gap-4">
                <dt className="text-taupe">
                  {fill(rewardsText.pointsLine, {
                    points: String(discount.points.used),
                  })}
                </dt>
                <dd className="tabular-nums text-onyx">
                  <span dir="ltr">−{money(discount.points.valueMinor)}</span>
                </dd>
              </div>
            )}
            <div className="flex justify-between gap-4">
              <dt className="text-taupe">{t.delivery}</dt>
              <dd className="text-end tabular-nums text-onyx">
                {totals.deliveryMinor === null ? (
                  <span className="text-taupe">{t.deliveryLater}</span>
                ) : totals.deliveryDiscountMinor > 0 ? (
                  <>
                    <s className="me-2 text-taupe">
                      {money(totals.deliveryDiscountMinor)}
                    </s>
                    {t.free}
                  </>
                ) : totals.deliveryMinor === 0 ? (
                  t.free
                ) : (
                  money(totals.deliveryMinor)
                )}
              </dd>
            </div>
            {tax && !tax.pricesIncludeTax && (
              <AddedTaxRows
                parts={tax.breakdown}
                money={money}
                locale={locale}
                fallback={t.taxFallback}
              />
            )}
            <div className="mt-2 flex items-baseline justify-between gap-4 border-t border-line pt-4">
              <dt className="text-onyx">{t.total}</dt>
              <dd className="font-display text-2xl tabular-nums text-onyx">
                {money(totals.totalMinor)}
              </dd>
            </div>
          </dl>
          <CouponForm
            locale={locale}
            applied={discount.coupon?.code ?? null}
            labels={{
              code: rewardsText.codeLabel,
              apply: rewardsText.codeApply,
              remove: rewardsText.codeRemove,
              line: discount.coupon
                ? discount.coupon.kind === "free_shipping"
                  ? fill(rewardsText.freeDeliveryLine, {
                      code: `\u2066${discount.coupon.code}\u2069`,
                    })
                  : fill(rewardsText.codeLine, {
                      code: `\u2066${discount.coupon.code}\u2069`,
                    })
                : "",
            }}
          />
          {draft.couponCode && !discount.coupon && (
            <Notice tone="topaz">
              {couponProblemText(
                rewardsText,
                discount.couponProblem ?? "unknown",
                discount.minimumMinor !== null
                  ? money(discount.minimumMinor)
                  : null,
              )}
            </Notice>
          )}
          {pointsOffer && (
            <PointsForm
              locale={locale}
              using={discount.points.used}
              balance={discount.points.balance}
              labels={{
                title: rewardsText.pointsTitle,
                balance: fill(rewardsText.pointsBalance, {
                  points: String(discount.points.balance),
                }),
                rule:
                  pointsOffer.per100 !== null
                    ? fill(rewardsText.pointsRule, {
                        points: "100",
                        amount: money(pointsOffer.per100),
                        share: String(loyalty.maxSharePercent),
                      })
                    : "",
                amount: rewardsText.pointsAmount,
                use: rewardsText.pointsUse,
                stop: rewardsText.pointsStop,
                using:
                  discount.points.used > 0
                    ? fill(rewardsText.pointsUsing, {
                        points: String(discount.points.used),
                      })
                    : null,
              }}
            />
          )}
          {tax?.pricesIncludeTax && (
            <IncludedTax
              parts={tax.breakdown}
              money={money}
              locale={locale}
              fallback={t.taxFallback}
              template={t.taxIncluded}
            />
          )}
          {dutyNotes.length > 0 && (
            <Notice tone="sapphire">
              {dutyNotes.map((note) => (
                <span key={note} className="block">
                  {note}
                </span>
              ))}
            </Notice>
          )}
          {view.converted && (
            <p className="text-sm text-taupe">
              {dict.productPage.convertedNote}
            </p>
          )}
        </aside>
      </div>
    </Frame>
  );
}

function Frame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="page-gutter pb-24 pt-10 sm:pt-14">
      <div className="mx-auto flex max-w-[var(--container-page)] flex-col gap-8">
        <h1 className="font-display text-4xl text-onyx md:text-5xl">{title}</h1>
        {children}
      </div>
    </div>
  );
}

/** "2026-12-16" → "Wed, 16 Dec" in the page's language (the carrier's date, not a moment in time). */
function carrierDate(date: string, locale: Locale): string {
  return new Intl.DateTimeFormat(intlLocale[locale], {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}

/**
 * A delivery option in words: name, time, whose price it is and the price. A store rate says so; a
 * carrier price names the carrier, and a delivery date appears only when the carrier gave one.
 */
function describe(
  option: DeliveryOption,
  dict: Dictionary,
  locale: Locale,
): MethodChoice {
  const t = dict.checkout;
  if (option.source === "carrier" && option.carrierName) {
    const carrier = option.carrierName;
    const arrives =
      option.estimateFrom && option.estimateTo
        ? option.estimateFrom === option.estimateTo
          ? fill(t.carrierArrives, {
              carrier,
              date: carrierDate(option.estimateFrom, locale),
            })
          : fill(t.carrierArrivesRange, {
              carrier,
              from: carrierDate(option.estimateFrom, locale),
              to: carrierDate(option.estimateTo, locale),
            })
        : "";
    return {
      id: option.id,
      name: option.name,
      detail: [arrives, fill(t.carrierRate, { carrier })]
        .filter(Boolean)
        .join(". "),
      note:
        option.freeOverMinor != null && option.priceMinor > 0
          ? fill(t.freeOver, {
              amount: formatMoney(
                option.freeOverMinor,
                option.currency,
                locale,
              ),
            })
          : "",
      price:
        option.priceMinor === 0
          ? t.free
          : formatMoney(option.priceMinor, option.currency, locale),
    };
  }
  const days =
    option.minDays != null && option.maxDays != null
      ? option.minDays === option.maxDays
        ? fill(t.daysSame, { days: option.minDays })
        : fill(t.days, { min: option.minDays, max: option.maxDays })
      : "";
  const freeOver =
    option.freeOverMinor != null && option.priceMinor > 0
      ? fill(t.freeOver, {
          amount: formatMoney(option.freeOverMinor, option.currency, locale),
        })
      : "";
  return {
    id: option.id,
    name: option.name,
    detail: [days, t.flatRate].filter(Boolean).join(". "),
    note: freeOver,
    price:
      option.priceMinor === 0
        ? t.free
        : formatMoney(option.priceMinor, option.currency, locale),
  };
}
