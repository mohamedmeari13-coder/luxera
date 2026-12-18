"use client";

import Image from "next/image";
import { useState, type ReactNode } from "react";
import { Hallmark } from "@/components/brand/Hallmark";
import { Icon } from "@/components/ui/Icon";
import { fill } from "@/i18n/fill";
import type { ProductOption } from "@/lib/catalog/product";
import type { CatalogImage } from "@/lib/catalog/shared";
import { cn } from "@/lib/cn";
import { AddToBag, type AddToBagProps } from "./AddToBag";

export type ViewVariant = {
  id: string;
  sku: string;
  values: Record<string, string>;
  available: number;
  low: boolean;
  imageIds: string[];
  hallmark: { mark: string; meaning: string } | null;
  /** Has a price the store can charge. */
  priced: boolean;
};

type Labels = {
  pictures: string;
  showPicture: string;
  inStock: string;
  lowStock: string;
  soldOutVariant: string;
  optionSoldOut: string;
  update: string;
};

type Props = {
  name: string;
  images: CatalogImage[];
  options: ProductOption[];
  variants: ViewVariant[];
  initialVariantId: string;
  /** The price of each variant, rendered on the server. */
  prices: Record<string, ReactNode>;
  header: ReactNode;
  /** The add-to-bag button, for the chosen variant while it is in stock. */
  purchase: AddToBagProps;
  details: ReactNode;
  labels: Labels;
  /** This page's address, for the no-script option form. */
  action: string;
};

const SWATCH_KINDS = new Set(["metal", "color"]);

/**
 * The product's pictures and choices. Picking a metal, color or size switches the variant at once:
 * its price, stock and pictures change, and the address records it (?variant=SKU) so it can be shared.
 * Without JavaScript the choices are a form that reloads the page with the chosen variant.
 */
export function ProductView({
  name,
  images,
  options,
  variants,
  initialVariantId,
  prices,
  header,
  purchase,
  details,
  labels,
  action,
}: Props) {
  const [selectedId, setSelectedId] = useState(initialVariantId);
  const [pictureIndex, setPictureIndex] = useState(0);
  const selected = variants.find((v) => v.id === selectedId) ?? variants[0]!;
  const pictures = selected.imageIds
    .map((id) => images.find((image) => image.id === id))
    .filter((image): image is CatalogImage => Boolean(image));
  const picture = pictures[pictureIndex] ?? pictures[0];

  const choose = (code: string, value: string) => {
    const wanted = { ...selected.values, [code]: value };
    const matches = (v: ViewVariant) =>
      options.filter((o) => v.values[o.code] === wanted[o.code]).length;
    const next =
      variants.find((v) =>
        options.every((o) => v.values[o.code] === wanted[o.code]),
      ) ??
      variants
        .filter((v) => v.values[code] === value)
        .sort(
          (a, b) =>
            matches(b) - matches(a) ||
            Number(b.available > 0) - Number(a.available > 0),
        )[0];
    if (!next || next.id === selected.id) return;
    const samePictures = next.imageIds.join() === selected.imageIds.join();
    setSelectedId(next.id);
    if (!samePictures) setPictureIndex(0);
    // Record the choice in the address (no new history entry), so a shared link opens this variant.
    const url = new URL(window.location.href);
    for (const option of options) url.searchParams.delete(option.code);
    url.searchParams.set("variant", next.sku);
    // null, not history.state: Next.js only follows the new address when its own state is not passed.
    window.history.replaceState(null, "", url);
  };

  /** The variant you would get by changing only this option, if it exists. */
  const neighbour = (code: string, value: string) =>
    variants.find(
      (v) =>
        v.values[code] === value &&
        options.every(
          (o) =>
            o.code === code || v.values[o.code] === selected.values[o.code],
        ),
    );

  return (
    <div className="mt-6 grid gap-10 lg:mt-8 lg:grid-cols-12 lg:gap-16">
      <section
        aria-label={fill(labels.pictures, { name })}
        className="lg:col-span-7"
      >
        <div className="relative aspect-[4/5] overflow-hidden bg-sand">
          {picture && (
            <Image
              key={picture.id}
              src={picture.src}
              alt={picture.alt}
              width={picture.width}
              height={picture.height}
              loading="eager"
              fetchPriority="high"
              sizes="(min-width: 1024px) 55vw, 100vw"
              className="h-full w-full object-cover"
            />
          )}
        </div>
        {pictures.length > 1 && (
          <ul className="mt-3 grid grid-cols-5 gap-3 sm:grid-cols-6">
            {pictures.map((image, index) => (
              <li key={image.id}>
                <button
                  type="button"
                  onClick={() => setPictureIndex(index)}
                  aria-label={fill(labels.showPicture, {
                    number: index + 1,
                    total: pictures.length,
                  })}
                  aria-current={image.id === picture?.id ? "true" : undefined}
                  className="block aspect-[4/5] w-full overflow-hidden bg-sand outline-offset-2 ring-onyx aria-[current]:ring-1"
                >
                  <Image
                    src={image.src}
                    alt=""
                    width={image.width}
                    height={image.height}
                    sizes="120px"
                    className="h-full w-full object-cover"
                  />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="flex flex-col gap-7 lg:sticky lg:top-8 lg:col-span-5 lg:self-start">
        {header}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xl">
          {prices[selected.id]}
          {selected.hallmark && (
            <Hallmark
              mark={selected.hallmark.mark}
              meaning={selected.hallmark.meaning}
            />
          )}
        </div>

        {options.length > 0 && (
          <form method="get" action={action} className="flex flex-col gap-6">
            {options.map((option) => {
              const current = option.values.find(
                (v) => v.code === selected.values[option.code],
              );
              const swatches =
                SWATCH_KINDS.has(option.kind) &&
                option.values.every((v) => v.swatchHex);
              return (
                <fieldset key={option.code}>
                  <legend className="mb-3 text-sm text-taupe">
                    <span className="font-medium text-onyx">{option.name}</span>
                    {current && <span>: {current.name}</span>}
                  </legend>
                  <div
                    className={cn(
                      "flex flex-wrap",
                      swatches ? "gap-3" : "gap-2",
                    )}
                  >
                    {option.values.map((value) => {
                      const target = neighbour(option.code, value.code);
                      const soldOut = target ? target.available === 0 : false;
                      const checked =
                        selected.values[option.code] === value.code;
                      return (
                        <label
                          key={value.code}
                          className="relative cursor-pointer"
                          title={value.name}
                        >
                          <input
                            type="radio"
                            name={option.code}
                            value={value.code}
                            checked={checked}
                            onChange={() => choose(option.code, value.code)}
                            className="peer sr-only"
                          />
                          {swatches ? (
                            <span
                              className={cn(
                                "block size-9 rounded-full border border-onyx/15 outline-offset-[3px] peer-checked:outline-2 peer-checked:outline-onyx peer-focus-visible:outline-2 peer-focus-visible:outline-gold-ink",
                                soldOut && "opacity-45",
                              )}
                              style={{
                                background: `radial-gradient(circle at 32% 28%, #ffffff99, transparent 45%), ${value.swatchHex}`,
                              }}
                            />
                          ) : (
                            <span
                              className={cn(
                                "flex h-11 min-w-12 items-center justify-center rounded-[var(--radius-control)] border border-stroke/60 bg-ivory px-3 text-[0.9375rem] tabular-nums text-onyx",
                                "peer-checked:border-onyx peer-checked:bg-onyx peer-checked:text-pearl peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-gold-ink",
                                soldOut &&
                                  "text-taupe line-through decoration-taupe/70 peer-checked:text-pearl/80",
                              )}
                            >
                              {value.name}
                            </span>
                          )}
                          <span className="sr-only">
                            {soldOut
                              ? fill(labels.optionSoldOut, {
                                  value: value.name,
                                })
                              : value.name}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              );
            })}
            <noscript>
              <button
                type="submit"
                className="h-11 self-start border border-onyx px-5 text-sm text-onyx"
              >
                {labels.update}
              </button>
            </noscript>
          </form>
        )}

        <p
          role="status"
          className={cn(
            "flex items-center gap-2 text-[0.9375rem]",
            selected.available === 0
              ? "text-garnet"
              : selected.low
                ? "text-topaz"
                : "text-emerald",
          )}
        >
          <Icon name={selected.available === 0 ? "alert" : "check"} size={18} />
          {selected.available === 0
            ? labels.soldOutVariant
            : selected.low
              ? fill(labels.lowStock, { count: selected.available })
              : labels.inStock}
        </p>

        {selected.available > 0 && selected.priced && (
          <AddToBag key={selected.id} variantId={selected.id} {...purchase} />
        )}
        {details}
      </div>
    </div>
  );
}
