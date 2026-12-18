import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { removeBagLine } from "@/app/actions/bag";
import { QuantityForm } from "@/components/bag/QuantityForm";
import { ButtonLink } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { Price } from "@/components/ui/Price";
import { getDb } from "@/db";
import { isLocale } from "@/i18n/config";
import { fill, getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";
import { privatePage } from "@/lib/auth/page-meta";
import { viewBag, type BagLine, type BagView } from "@/lib/bag/core";
import { currentBagId } from "@/lib/bag/session";
import { currencyName, formatMoney } from "@/lib/money/format";
import { getDisplayCurrency } from "@/lib/preferences";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/bag">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return privatePage(getDictionary(locale).bag.title);
}

export default async function BagPage({ params }: PageProps<"/[locale]/bag">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const dict = getDictionary(locale);
  const [bagId, display] = await Promise.all([
    currentBagId(),
    getDisplayCurrency(),
  ]);
  const view: BagView | null = bagId
    ? await viewBag(await getDb(), bagId, locale, display)
    : null;
  const shopHref = localizePath(locale, "/shop");

  if (!view || view.lines.length === 0) {
    return (
      <div className="page-gutter pb-24 pt-10 sm:pt-14">
        <div className="mx-auto flex max-w-[var(--container-page)] flex-col items-start gap-6">
          <h1 className="font-display text-4xl text-onyx md:text-5xl">
            {dict.bag.title}
          </h1>
          <p className="text-[1.0625rem] text-taupe">{dict.bag.empty}</p>
          <ButtonLink href={shopHref} variant="solid">
            {dict.bag.continueShopping}
          </ButtonLink>
        </div>
      </div>
    );
  }

  const money = (minor: number) => formatMoney(minor, view.currency, locale);
  return (
    <div className="page-gutter pb-24 pt-10 sm:pt-14">
      <div className="mx-auto grid max-w-[var(--container-page)] gap-x-16 gap-y-10 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section aria-labelledby="bag-title" className="min-w-0">
          <header className="flex items-baseline justify-between gap-4 border-b border-onyx/80 pb-4">
            <h1
              id="bag-title"
              className="font-display text-4xl text-onyx md:text-5xl"
            >
              {dict.bag.title}
            </h1>
            <p className="text-[0.9375rem] tabular-nums text-taupe">
              {fill(dict.bag.count, { count: view.count })}
            </p>
          </header>
          <ul className="divide-y divide-line">
            {view.lines.map((line) => (
              <li
                key={line.id}
                className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-5 py-6 sm:grid-cols-[7rem_minmax(0,1fr)_auto]"
              >
                <Link
                  href={line.href}
                  tabIndex={-1}
                  aria-hidden="true"
                  className="block self-start bg-sand/50"
                >
                  {line.image && (
                    <Image
                      src={line.image.src}
                      alt=""
                      width={line.image.width}
                      height={line.image.height}
                      sizes="112px"
                      className="aspect-[4/5] w-full object-cover"
                    />
                  )}
                </Link>
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Link
                    href={line.href}
                    className="font-display text-xl leading-snug text-onyx hover:underline hover:decoration-gold-ink hover:underline-offset-4"
                  >
                    {line.title}
                  </Link>
                  {line.options && (
                    <p className="text-sm text-taupe">{line.options}</p>
                  )}
                  {line.price && (
                    <Price
                      amountMinor={line.price.amountMinor}
                      saleMinor={line.price.saleMinor}
                      currency={line.price.currency}
                      locale={locale}
                      dict={dict}
                      size="sm"
                    />
                  )}
                  {line.status === "unavailable" && (
                    <p className="text-sm text-garnet">
                      {dict.bag.unavailable}
                    </p>
                  )}
                  {line.lowered && (
                    <p className="text-sm text-topaz">
                      {fill(dict.bag.reduced, { count: line.maxQuantity })}
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-2">
                    {line.status === "ok" && (
                      <QuantityForm
                        lineId={line.id}
                        quantity={line.quantity}
                        max={line.maxQuantity}
                        label={fill(dict.bag.quantityOf, {
                          name: lineName(line),
                        })}
                        updateLabel={dict.productPage.showOption}
                      />
                    )}
                    <form action={removeBagLine}>
                      <input type="hidden" name="lineId" value={line.id} />
                      <button
                        type="submit"
                        aria-label={fill(dict.bag.removeItem, {
                          name: lineName(line),
                        })}
                        className="min-h-10 text-sm text-taupe underline decoration-line underline-offset-4 hover:text-onyx"
                      >
                        {dict.bag.remove}
                      </button>
                    </form>
                  </div>
                </div>
                <p className="col-start-2 mt-3 text-[0.9375rem] tabular-nums text-onyx sm:col-start-3 sm:mt-0 sm:text-end">
                  {line.status === "ok" ? money(line.lineMinor) : null}
                </p>
              </li>
            ))}
          </ul>
        </section>
        <aside
          aria-labelledby="bag-summary"
          className="flex h-fit flex-col gap-5 bg-ivory p-6 lg:sticky lg:top-6"
        >
          <h2 id="bag-summary" className="sr-only">
            {dict.checkout.summaryTitle}
          </h2>
          <dl className="flex items-baseline justify-between gap-4">
            <dt className="text-[0.9375rem] text-onyx">{dict.bag.subtotal}</dt>
            <dd className="font-display text-2xl tabular-nums text-onyx">
              {money(view.subtotalMinor)}
            </dd>
          </dl>
          <p className="text-sm text-taupe">{dict.bag.deliveryNote}</p>
          {view.shownInBase && (
            <Notice tone="sapphire">
              {fill(dict.bag.shownInBase, {
                currency: currencyName(display, locale),
              })}
            </Notice>
          )}
          {view.converted && (
            <p className="text-sm text-taupe">
              {dict.productPage.convertedNote}
            </p>
          )}
          {view.ready ? (
            <ButtonLink
              href={localizePath(locale, "/checkout")}
              variant="solid"
              size="lg"
              className="w-full"
            >
              {dict.bag.checkout}
            </ButtonLink>
          ) : (
            <Notice tone="topaz">{dict.bag.unavailable}</Notice>
          )}
          <Link
            href={shopHref}
            className="self-center text-sm text-taupe underline decoration-line underline-offset-4 hover:text-onyx"
          >
            {dict.bag.continueShopping}
          </Link>
        </aside>
      </div>
    </div>
  );
}

/** A line's name for screen readers: the piece and its variant, so two sizes of one ring differ. */
function lineName(line: BagLine): string {
  return line.options ? `${line.title}, ${line.options}` : line.title;
}
