import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Hallmark } from "@/components/brand/Hallmark";
import { Monogram } from "@/components/brand/Monogram";
import { Wordmark } from "@/components/brand/Wordmark";
import { ProductCard } from "@/components/catalog/ProductCard";
import {
  ParcelTracking,
  type ParcelView,
} from "@/components/order/ParcelTracking";
import { SampleArt } from "@/components/catalog/SampleArt";
import { SwatchGroup } from "@/components/catalog/SwatchGroup";
import { Accordion } from "@/components/ui/Accordion";
import { Badge } from "@/components/ui/Badge";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { Button } from "@/components/ui/Button";
import { CheckboxField, SelectField, TextField } from "@/components/ui/Field";
import { Icon, iconNames } from "@/components/ui/Icon";
import { Notice } from "@/components/ui/Notice";
import { Price } from "@/components/ui/Price";
import { Rating } from "@/components/ui/Rating";
import { attributeSeeds, categoryTree } from "@/db/seed/reference";
import {
  htmlLang,
  intlLocale,
  isLocale,
  localeDirection,
  type Locale,
} from "@/i18n/config";
import { fill, getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import { brandGuideIsOpen } from "@/lib/brand-guide";
import { currencyCodes, type CurrencyCode } from "@/lib/money/currencies";
import { formatMoney } from "@/lib/money/format";
import { getDisplayCurrency } from "@/lib/preferences";
import { trackingLink } from "@/lib/shipping/capabilities";
import { getBrandName } from "@/lib/store-settings";

export const metadata: Metadata = {
  title: "Brand guide",
  robots: { index: false, follow: false },
};

/*
 * The brand guide: logo, colour, type, hallmarks, icons and every component in their states. Its
 * explanations are in English; the component specimens render in the page's language and direction,
 * so switching language here shows the Arabic and Hebrew layouts.
 */

const colours = [
  {
    name: "Pearl",
    token: "pearl",
    hex: "#F7F3EB",
    role: "Page ground. Ivory with a little warmth.",
    text: "Onyx 17:1",
  },
  {
    name: "Ivory",
    token: "ivory",
    hex: "#FBF8F2",
    role: "Raised surfaces: fields, menus, cards.",
    text: "Onyx 18:1",
  },
  {
    name: "Sand",
    token: "sand",
    hex: "#E9DDC9",
    role: "Warm beige. Photo ground and quiet panels.",
    text: "Onyx 14:1",
  },
  {
    name: "Champagne",
    token: "champagne",
    hex: "#C8A96E",
    role: "Hairlines, swatches and the foil. Never text.",
    text: "Decorative",
  },
  {
    name: "Gold ink",
    token: "gold-ink",
    hex: "#7F5E2A",
    role: "Gold for small text, stars, hallmarks and focus rings.",
    text: "On pearl 5.4:1",
  },
  {
    name: "Onyx",
    token: "onyx",
    hex: "#16130F",
    role: "Text and the main buttons. A warm black.",
    text: "On pearl 17:1",
  },
  {
    name: "Taupe",
    token: "taupe",
    hex: "#6A6155",
    role: "Secondary text: hints, materials, captions.",
    text: "On pearl 5.5:1",
  },
  {
    name: "Stroke",
    token: "stroke",
    hex: "#8A8072",
    role: "Borders of fields and controls.",
    text: "On pearl 3.5:1",
  },
];

const stones = [
  { name: "Garnet", hex: "#9A2A38", role: "Errors and sale prices" },
  { name: "Emerald", hex: "#2D6A4F", role: "Done, saved, paid" },
  { name: "Topaz", hex: "#8A5A0E", role: "Attention: low stock" },
  { name: "Sapphire", hex: "#2B4A7B", role: "Information" },
];

const scale = [
  ["5xl", "68px", "Hero statements"],
  ["4xl", "50px", "Page titles"],
  ["3xl", "38px", "Section titles"],
  ["2xl", "28px", "Product name on its page"],
  ["xl", "22px", "Product names in grids"],
  ["lg", "19px", "Lead paragraphs"],
  ["base", "16px", "Body text"],
  ["sm", "14px", "Hints, captions, meta"],
  ["xs", "12px", "Badges"],
] as const;

const typeSpecimens: Array<{
  locale: Locale;
  display: string;
  text: string;
  faces: string;
}> = [
  {
    locale: "en",
    display: "Jewelry and accessories, chosen piece by piece.",
    text: "A single freshwater pearl hangs from an 18k gold stud. It is drilled by hand and set so it turns as you move.",
    faces: "Display: Bellefair\nText: Jost",
  },
  {
    locale: "he",
    display: "תכשיטים ואקססוריז, שנבחרו פריט אחר פריט.",
    text: "פנינת מים מתוקים אחת תלויה על עגיל צמוד מזהב 18 קראט. היא נקדחת ביד ומשובצת כך שתסתובב עם כל תנועה.",
    faces: "Display: Bellefair\nText: Assistant",
  },
  {
    locale: "ar",
    display: "مجوهرات وإكسسوارات، نختارها قطعةً قطعة.",
    text: "لؤلؤة واحدة من المياه العذبة تتدلّى من قرط ذهبي عيار 18. تُثقب يدوياً وتُركَّب بحيث تدور مع كل حركة.",
    faces: "Display: Markazi Text\nText: Readex Pro",
  },
];

const sampleAmounts: Record<
  "ring" | "pearl" | "pendant",
  Record<CurrencyCode, number>
> = {
  ring: { ILS: 125000, EUR: 32000, GBP: 27500, USD: 34500 },
  pearl: { ILS: 49000, EUR: 12500, GBP: 10500, USD: 13500 },
  pendant: { ILS: 68000, EUR: 17500, GBP: 15000, USD: 18900 },
};

export default async function BrandGuidePage({
  params,
}: PageProps<"/[locale]/brand">) {
  const { locale } = await params;
  if (!isLocale(locale) || !brandGuideIsOpen()) notFound();
  const dict = getDictionary(locale);
  const [currency, brandName] = await Promise.all([
    getDisplayCurrency(),
    getBrandName(),
  ]);
  const dir = localeDirection[locale];

  const metal = attributeSeeds.find((a) => a.code === "metal")!;
  const metalName = (code: string) => {
    const value = metal.values.find((v) => v.code === code)!;
    return value.name[locale] ?? value.name.en;
  };
  const hallmarkFor = (code: string) => {
    const value = metal.values.find((v) => v.code === code)!;
    return value.hallmark
      ? { mark: value.hallmark, meaning: value.name[locale] ?? value.name.en }
      : undefined;
  };
  const jewelry = categoryTree[0]!;
  const rings = jewelry.children!.find((c) => c.code === "rings")!;
  const regionNames = new Intl.DisplayNames([intlLocale[locale]], {
    type: "region",
  });

  return (
    <div className="page-gutter py-14 sm:py-20" lang="en" dir="ltr">
      <div className="mx-auto flex max-w-[var(--container-page)] flex-col gap-24">
        <header className="grid gap-6 md:grid-cols-12">
          <h1 className="text-4xl md:col-span-6 md:text-5xl">Brand guide</h1>
          <p className="max-w-[60ch] text-lg text-taupe md:col-span-5 md:col-start-8">
            How {brandName} looks, reads and behaves. Explanations are in
            English; the component specimens below follow the page language, so
            switch to Arabic or Hebrew at the top to check the right-to-left
            layout.
          </p>
        </header>

        <GuideSection
          title="Logo"
          intro="A typeset wordmark with one signature: the accent of the É is a cut gem. The monogram is for small spaces."
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Tile
              className="bg-pearl ring-1 ring-line"
              caption="Onyx on pearl: the everyday wordmark"
            >
              <Wordmark name={brandName} className="text-[2rem]" />
            </Tile>
            <Tile
              className="bg-onyx"
              caption="Foil on onyx: packaging, the home page"
              captionTone="light"
            >
              <Wordmark name={brandName} tone="foil" className="text-[2rem]" />
            </Tile>
            <Tile
              className="bg-sand"
              caption="Monogram: favicon, seals, footer"
            >
              <div className="flex items-center gap-6">
                <Monogram size={64} />
                <Monogram size={40} tone="onyx" />
                <Monogram size={24} tone="onyx" />
              </div>
            </Tile>
          </div>
          <ul className="mt-6 grid gap-2 text-[0.9375rem] text-taupe sm:grid-cols-2">
            <li>Clear space: the height of the E on every side.</li>
            <li>
              Smallest size: 96px wide for the wordmark, 16px for the monogram.
            </li>
            <li>
              The wordmark is always Bellefair capitals, left to right, in every
              language.
            </li>
            <li>
              Never stretch it, outline it, add shadows or recolour it outside
              onyx, pearl and foil.
            </li>
          </ul>
        </GuideSection>

        <GuideSection
          title="Colour"
          intro="Pearl, sand and onyx carry the page. Champagne gold appears in small, deliberate amounts: hairlines, swatches, the foil."
        >
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {colours.map((colour) => (
              <div key={colour.token} className="flex flex-col gap-2.5">
                <div
                  className="aspect-[3/2] ring-1 ring-onyx/10"
                  style={{ background: colour.hex }}
                />
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-medium">{colour.name}</span>
                  <span className="text-sm tabular-nums text-taupe">
                    {colour.hex}
                  </span>
                </div>
                <p className="text-sm text-taupe">{colour.role}</p>
                <p className="text-xs text-taupe">{colour.text}</p>
              </div>
            ))}
          </div>
          <h3 className="mt-12 text-2xl">Status colours, named after stones</h3>
          <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
            {stones.map((stone) => (
              <div key={stone.name} className="flex items-center gap-3">
                <span
                  className="size-10 shrink-0 rounded-full"
                  style={{ background: stone.hex }}
                />
                <span className="flex flex-col">
                  <span className="font-medium">{stone.name}</span>
                  <span className="text-sm text-taupe">{stone.role}</span>
                </span>
              </div>
            ))}
          </div>
        </GuideSection>

        <GuideSection
          title="Typography"
          intro="A high-contrast serif for display in every script, and a calm sans for reading. Arabic is never letter-spaced; it gets more line height."
        >
          <div className="flex flex-col divide-y divide-line border-y border-line">
            {typeSpecimens.map((specimen) => (
              <div
                key={specimen.locale}
                lang={htmlLang[specimen.locale]}
                dir={localeDirection[specimen.locale]}
                className="grid gap-4 py-8 md:grid-cols-12"
              >
                <p
                  className="whitespace-pre-line text-sm text-taupe md:col-span-3"
                  lang="en"
                  dir="ltr"
                >
                  {specimen.faces}
                </p>
                <div className="flex flex-col gap-4 md:col-span-9">
                  <p
                    className={
                      specimen.locale === "ar"
                        ? "font-[family-name:var(--font-markazi)] text-4xl leading-[1.4]"
                        : "font-[family-name:var(--font-bellefair)] text-4xl leading-tight"
                    }
                  >
                    {specimen.display}
                  </p>
                  <p
                    className={
                      specimen.locale === "ar"
                        ? "max-w-[62ch] font-[family-name:var(--font-readex)] text-lg leading-[1.85] text-taupe"
                        : specimen.locale === "he"
                          ? "max-w-[62ch] font-[family-name:var(--font-assistant)] text-lg leading-relaxed text-taupe"
                          : "max-w-[62ch] font-[family-name:var(--font-jost)] text-lg leading-relaxed text-taupe"
                    }
                  >
                    {specimen.text}
                  </p>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-10 flex flex-col gap-3">
            {scale.map(([token, px, use]) => (
              <div
                key={token}
                className="grid grid-cols-[3.5rem_3.5rem_1fr] items-baseline gap-4 xl:grid-cols-[4rem_4rem_13rem_1fr]"
              >
                <span className="text-sm text-taupe">{token}</span>
                <span className="text-sm tabular-nums text-taupe">{px}</span>
                <span className="hidden text-sm text-taupe xl:block">
                  {use}
                </span>
                <span
                  className="font-display leading-tight"
                  style={{ fontSize: px }}
                >
                  Pearl
                </span>
              </div>
            ))}
          </div>
        </GuideSection>

        <GuideSection
          title="Hallmarks"
          intro="Jewellers strike a small stamp into metal to state its purity. The store uses the same cartouche to state facts about a piece, never as decoration."
        >
          <div className="flex flex-wrap gap-8">
            {metal.values
              .filter((value) => value.hallmark)
              .map((value) => (
                <div key={value.code} className="flex items-center gap-3">
                  <Hallmark mark={value.hallmark!} meaning={value.name.en} />
                  <span className="text-[0.9375rem] text-taupe">
                    {value.name.en}
                  </span>
                </div>
              ))}
          </div>
        </GuideSection>

        <GuideSection
          title="Icons"
          intro="24px grid, hairline strokes with round ends. Arrows and the return icon mirror in Arabic and Hebrew."
        >
          <div
            className="grid grid-cols-3 border-s border-t border-line sm:grid-cols-6 lg:grid-cols-9"
            dir={dir}
          >
            {iconNames.map((name) => (
              <div
                key={name}
                className="flex flex-col items-center gap-2 border-e border-b border-line px-2 py-5"
              >
                <Icon name={name} size={24} />
                <span className="text-xs text-taupe" lang="en">
                  {name}
                </span>
              </div>
            ))}
          </div>
        </GuideSection>

        <section
          className="flex flex-col gap-10 border-t border-line pt-12"
          lang={htmlLang[locale]}
          dir={dir}
        >
          <div className="grid gap-4 md:grid-cols-12" lang="en" dir="ltr">
            <h2 className="text-3xl md:col-span-4">Components</h2>
            <p className="max-w-[60ch] text-taupe md:col-span-7 md:col-start-6">
              Shown in the page language ({htmlLang[locale]},{" "}
              {dir === "rtl" ? "right to left" : "left to right"}) and in the
              currency chosen at the top ({currency}). Sample products use drawn
              artwork until real photography exists.
            </p>
          </div>

          <Specimen label="Buttons">
            <div className="flex flex-wrap items-center gap-4">
              <Button>{dict.notFound.action}</Button>
              <Button variant="outline">{dict.error.retry}</Button>
              <Button variant="foil" icon="lock">
                {fill(dict.guide.payAmount, {
                  amount: formatMoney(
                    sampleAmounts.ring[currency],
                    currency,
                    locale,
                  ),
                })}
              </Button>
              <Button variant="quiet">{dict.home.brandGuide}</Button>
              <Button disabled>{dict.preferences.apply}</Button>
              <Button busy>{dict.preferences.apply}</Button>
              <Button size="sm" variant="outline" icon="heart">
                {dict.guide.save}
              </Button>
            </div>
          </Specimen>

          <Specimen label="Fields">
            <div className="grid gap-6 md:grid-cols-2">
              <TextField
                label={dict.forms.emailLabel}
                type="email"
                name="email-demo"
                autoComplete="off"
                hint={dict.forms.emailHint}
              />
              <TextField
                label={dict.forms.emailLabel}
                type="email"
                name="email-error"
                autoComplete="off"
                defaultValue="name@"
                error={dict.forms.emailInvalid}
              />
              <SelectField
                label={dict.forms.countryLabel}
                name="country-demo"
                defaultValue="IL"
              >
                {(["IL", "GB", "FR", "DE", "US"] as const).map((code) => (
                  <option key={code} value={code}>
                    {regionNames.of(code)}
                  </option>
                ))}
              </SelectField>
              <div className="flex flex-col gap-6">
                <CheckboxField
                  label={dict.forms.giftLabel}
                  hint={dict.forms.giftHint}
                  name="gift-demo"
                />
                <SwatchGroup
                  name="metal-demo"
                  legend={dict.guide.metalLabel}
                  defaultValue="gold_18k"
                  options={[
                    "gold_18k",
                    "silver_925",
                    "gold_vermeil",
                    "stainless_steel",
                  ].map((code) => ({
                    value: code,
                    label: metalName(code),
                    hex: metal.values.find((v) => v.code === code)!.swatchHex!,
                  }))}
                />
              </div>
            </div>
          </Specimen>

          <Specimen label="Messages">
            <div className="grid gap-4 md:grid-cols-2">
              <Notice tone="garnet" title={dict.guide.noticeErrorTitle}>
                {dict.guide.noticeError}
              </Notice>
              <Notice tone="emerald" title={dict.guide.noticeDoneTitle}>
                {dict.guide.noticeDone}
              </Notice>
              <Notice tone="topaz">{dict.guide.noticeAttention}</Notice>
              <Notice tone="sapphire">{dict.guide.noticeInfo}</Notice>
            </div>
          </Specimen>

          <Specimen label="Prices, badges, rating, breadcrumbs">
            <div className="flex flex-col gap-6">
              <div className="flex flex-wrap gap-x-10 gap-y-3">
                {currencyCodes.map((code) => (
                  <Price
                    key={code}
                    amountMinor={sampleAmounts.ring[code]}
                    currency={code}
                    locale={locale}
                    dict={dict}
                    size="lg"
                  />
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-6">
                <Price
                  amountMinor={sampleAmounts.pendant[currency]}
                  saleMinor={Math.round(sampleAmounts.pendant[currency] * 0.8)}
                  currency={currency}
                  locale={locale}
                  dict={dict}
                  size="lg"
                />
                <Badge>{dict.product.new}</Badge>
                <Badge tone="garnet">{dict.product.sale}</Badge>
                <Badge tone="outline">{dict.product.soldOut}</Badge>
                <Rating value={4.6} count={28} dict={dict} />
              </div>
              <Breadcrumbs
                label={dict.guide.youAreHere}
                items={[
                  { label: dict.nav.home, href: localizePath(locale, "/") },
                  { label: jewelry.name[locale] ?? jewelry.name.en },
                  { label: rings.name[locale] ?? rings.name.en },
                ]}
              />
            </div>
          </Specimen>

          <Specimen label="Product cards">
            <div className="grid gap-x-6 gap-y-12 sm:grid-cols-2 lg:grid-cols-3">
              <ProductCard
                wishlist
                locale={locale}
                dict={dict}
                image={
                  <SampleArt kind="ring" label={dict.product.sampleImage} />
                }
                product={{
                  name: dict.guide.ringName,
                  material: metalName("gold_18k"),
                  hallmark: hallmarkFor("gold_18k"),
                  priceMinor: sampleAmounts.ring[currency],
                  currency,
                  isNew: true,
                }}
              />
              <ProductCard
                wishlist
                locale={locale}
                dict={dict}
                image={
                  <SampleArt kind="pearl" label={dict.product.sampleImage} />
                }
                product={{
                  name: dict.guide.pearlName,
                  material: metalName("gold_vermeil"),
                  hallmark: hallmarkFor("gold_vermeil"),
                  priceMinor: sampleAmounts.pearl[currency],
                  currency,
                  lowStock: 2,
                }}
              />
              <ProductCard
                wishlist
                locale={locale}
                dict={dict}
                image={
                  <SampleArt kind="pendant" label={dict.product.sampleImage} />
                }
                product={{
                  name: dict.guide.pendantName,
                  material: metalName("gold_plated"),
                  priceMinor: sampleAmounts.pendant[currency],
                  saleMinor: Math.round(sampleAmounts.pendant[currency] * 0.8),
                  currency,
                }}
              />
            </div>
          </Specimen>

          <Specimen label="Parcel tracking (sample parcels, not an order)">
            <div className="max-w-2xl">
              <ParcelTracking
                parcels={sampleParcels}
                locale={locale}
                labels={{
                  title: dict.order.trackingTitle,
                  parcel: dict.order.parcel,
                  returnParcel: dict.order.returnParcel,
                  trackingNumber: dict.order.trackingNumber,
                  trackDirect: dict.order.trackDirect,
                  trackSite: dict.order.trackSite,
                  carrierEstimate: dict.order.carrierEstimate,
                  carrierEstimateRange: dict.order.carrierEstimateRange,
                  deliveredOn: dict.order.deliveredOn,
                  history: dict.order.history,
                  carrierWords: dict.order.carrierWords,
                  statuses: dict.order.parcelStatuses,
                }}
              />
            </div>
          </Specimen>

          <Specimen label="Disclosure">
            <div className="max-w-xl">
              <Accordion
                items={[
                  {
                    title: dict.guide.materialsTitle,
                    content: dict.guide.materialsBody,
                    open: true,
                  },
                  { title: dict.guide.careTitle, content: dict.guide.careBody },
                ]}
              />
            </div>
          </Specimen>
        </section>

        <GuideSection
          title="Photography"
          intro="The product is the subject. Every photograph in a grid follows the same rules so the page reads as one collection."
        >
          <div className="grid gap-10 md:grid-cols-2">
            <ul className="flex list-disc flex-col gap-2.5 ps-5 text-[0.9375rem] text-taupe">
              <li>
                Portrait 4:5, at least 2000 × 2500 pixels, sRGB. The site makes
                AVIF and WebP from it.
              </li>
              <li>
                One piece per frame on warm sand or ivory silk; no props that
                could be mistaken for the product.
              </li>
              <li>
                Soft light from the top left, one shadow falling to the bottom
                right.
              </li>
              <li>
                The piece fills about half the frame, centred, photographed
                straight on or from slightly above.
              </li>
              <li>
                Second image: the piece worn, cropped close (ear, neck, wrist,
                hand). Faces are optional.
              </li>
              <li>
                True colour: gold must look like the metal it is. No filters, no
                added sparkle.
              </li>
              <li>
                Every photo has a description in all three languages for screen
                readers.
              </li>
            </ul>
            <div className="grid grid-cols-3 gap-3">
              {(["ring", "pearl", "pendant"] as const).map((kind) => (
                <div key={kind} className="aspect-[4/5]">
                  <SampleArt kind={kind} label="Sample artwork" />
                </div>
              ))}
            </div>
          </div>
        </GuideSection>

        <GuideSection title="Motion and voice" intro="Calm and exact.">
          <ul className="grid gap-3 text-[0.9375rem] text-taupe md:grid-cols-2">
            <li>
              One unprompted motion on the site: light crossing the foil
              wordmark once on the home page.
            </li>
            <li>
              Everything else moves only in answer to the visitor: a menu
              opening, a heart filling, a row expanding.
            </li>
            <li>
              Motion is switched off for visitors who ask their device for
              reduced motion.
            </li>
            <li>
              Sentence case everywhere. Buttons say what happens: “Save
              address”, “Pay ₪1,250”.
            </li>
            <li>
              Arabic and Hebrew speak to the reader in the feminine, as the
              store&apos;s customers are women.
            </li>
            <li>
              Errors say what happened and how to fix it. Nothing is promised
              that the store cannot verify.
            </li>
          </ul>
        </GuideSection>
      </div>
    </div>
  );
}

function GuideSection({
  title,
  intro,
  children,
}: {
  title: string;
  intro: string;
  children: ReactNode;
}) {
  return (
    <section className="grid gap-8 border-t border-line pt-12 md:grid-cols-12">
      <div className="flex flex-col gap-3 md:col-span-4">
        <h2 className="text-3xl">{title}</h2>
        <p className="max-w-[44ch] text-taupe">{intro}</p>
      </div>
      <div className="md:col-span-8">{children}</div>
    </section>
  );
}

/** Two made-up parcels to show the tracking panel: UPS's published sample number, an HFD-style number. */
const sampleParcels: ParcelView[] = [
  {
    id: "sample-ups",
    isReturn: false,
    carrierName: "UPS",
    status: "in_transit",
    trackingNumber: "1Z999AA10123456784",
    tracking: trackingLink("ups", "1Z999AA10123456784"),
    estimateFrom: "2026-12-17",
    estimateTo: "2026-12-18",
    deliveredAt: null,
    events: [
      {
        id: "e3",
        status: "in_transit",
        description: "Arrived at Facility",
        location: "Koeln, DE",
        occurredAt: new Date("2026-12-15T21:40:00Z"),
      },
      {
        id: "e2",
        status: "in_transit",
        description: "Departed from Facility",
        location: "Tel Aviv, IL",
        occurredAt: new Date("2026-12-15T03:10:00Z"),
      },
      {
        id: "e1",
        status: "registered",
        description: null,
        location: null,
        occurredAt: new Date("2026-12-14T09:00:00Z"),
      },
    ],
  },
  {
    id: "sample-hfd",
    isReturn: false,
    carrierName: "HFD",
    status: "registered",
    trackingNumber: "HFD-778899",
    tracking: trackingLink("hfd", "HFD-778899"),
    estimateFrom: null,
    estimateTo: null,
    deliveredAt: null,
    events: [],
  },
];

function Specimen({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-5 md:grid-cols-12">
      <p className="text-sm text-taupe md:col-span-3" lang="en" dir="ltr">
        {label}
      </p>
      <div className="md:col-span-9">{children}</div>
    </div>
  );
}

function Tile({
  children,
  caption,
  className,
  captionTone = "dark",
}: {
  children: ReactNode;
  caption: string;
  className: string;
  captionTone?: "dark" | "light";
}) {
  return (
    <figure
      className={`flex aspect-[4/3] flex-col justify-between overflow-hidden p-6 ${className}`}
    >
      <div className="flex flex-1 items-center justify-center">{children}</div>
      <figcaption
        className={
          captionTone === "light"
            ? "text-sm text-pearl/75"
            : "text-sm text-taupe"
        }
      >
        {caption}
      </figcaption>
    </figure>
  );
}
