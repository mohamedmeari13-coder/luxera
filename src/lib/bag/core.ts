import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { defaultLocale, type Locale } from "@/i18n/config";
import { exchangeRateFor } from "@/lib/catalog/rates";
import { imageSrc, isPublished, pick, productPath } from "@/lib/catalog/shared";
import { baseCurrency, type CurrencyCode } from "@/lib/money/currencies";
import {
  payableMinor,
  resolveShelfPrice,
  type ShelfPrice,
} from "@/lib/money/pricing";

/*
 * The bag, independent of Next.js. Quantities never go above the stock that exists (on hand minus
 * reserved) or 20 per piece. Prices are never stored in the bag: they are worked out again from the
 * catalogue every time the bag is shown, so a price change or a sale ending shows at once.
 */

export const MAX_PER_LINE = 20;

export type BagOwner = { userId: string | null; tokenHash: string | null };

export async function findBag(
  db: Database,
  owner: BagOwner,
): Promise<string | null> {
  if (owner.userId) {
    const [row] = await db
      .select({ id: s.carts.id })
      .from(s.carts)
      .where(
        and(eq(s.carts.userId, owner.userId), eq(s.carts.status, "active")),
      );
    return row?.id ?? null;
  }
  if (!owner.tokenHash) return null;
  const [row] = await db
    .select({ id: s.carts.id })
    .from(s.carts)
    .where(
      and(
        eq(s.carts.tokenHash, owner.tokenHash),
        eq(s.carts.status, "active"),
        isNull(s.carts.userId),
      ),
    );
  return row?.id ?? null;
}

const marketForCurrency: Record<CurrencyCode, string> = {
  ILS: "IL",
  EUR: "EU",
  GBP: "UK",
  USD: "INTL",
};

export async function createBag(
  db: Database,
  owner: BagOwner,
  locale: Locale,
  currency: CurrencyCode,
): Promise<string> {
  const [row] = await db
    .insert(s.carts)
    .values({
      userId: owner.userId,
      tokenHash: owner.userId ? null : owner.tokenHash,
      currencyCode: currency,
      marketCode: marketForCurrency[currency],
      locale,
    })
    .returning({ id: s.carts.id });
  return row!.id;
}

/** Stock that can still be sold for a variant, across locations. */
export async function availableStock(
  db: Database,
  variantIds: string[],
): Promise<Map<string, number>> {
  if (variantIds.length === 0) return new Map();
  const rows = await db
    .select({
      variantId: s.inventory.variantId,
      available: sql<number>`coalesce(sum(${s.inventory.onHand} - ${s.inventory.reserved}), 0)::int`,
    })
    .from(s.inventory)
    .where(inArray(s.inventory.variantId, variantIds))
    .groupBy(s.inventory.variantId);
  return new Map(
    rows.map((row) => [row.variantId, Math.max(0, row.available)]),
  );
}

/** Variants a shopper may buy: active, on a published product, with a price in the base currency. */
export async function sellableVariants(
  db: Database,
  variantIds: string[],
): Promise<Set<string>> {
  if (variantIds.length === 0) return new Set();
  const rows = await db
    .select({ id: s.productVariants.id })
    .from(s.productVariants)
    .innerJoin(s.products, eq(s.products.id, s.productVariants.productId))
    .innerJoin(
      s.variantPrices,
      and(
        eq(s.variantPrices.variantId, s.productVariants.id),
        eq(s.variantPrices.currencyCode, baseCurrency),
      ),
    )
    .where(
      and(
        inArray(s.productVariants.id, variantIds),
        eq(s.productVariants.isActive, true),
        isPublished(),
      ),
    );
  return new Set(rows.map((row) => row.id));
}

export type AddResult =
  | { kind: "added"; quantity: number; limited: boolean }
  | { kind: "allInBag" }
  | { kind: "soldOut" }
  | { kind: "notSellable" };

export async function addToBag(
  db: Database,
  bagId: string,
  variantId: string,
  quantity: number,
): Promise<AddResult> {
  const asked = Number.isFinite(quantity)
    ? Math.max(1, Math.floor(quantity))
    : 1;
  if (!(await sellableVariants(db, [variantId])).has(variantId))
    return { kind: "notSellable" };
  const available = (await availableStock(db, [variantId])).get(variantId) ?? 0;
  if (available === 0) return { kind: "soldOut" };
  const [line] = await db
    .select({ id: s.cartItems.id, quantity: s.cartItems.quantity })
    .from(s.cartItems)
    .where(
      and(eq(s.cartItems.cartId, bagId), eq(s.cartItems.variantId, variantId)),
    );
  const inBag = line?.quantity ?? 0;
  const ceiling = Math.min(available, MAX_PER_LINE);
  if (inBag >= ceiling) return { kind: "allInBag" };
  const next = Math.min(inBag + asked, ceiling);
  if (line)
    await db
      .update(s.cartItems)
      .set({ quantity: next })
      .where(eq(s.cartItems.id, line.id));
  else
    await db
      .insert(s.cartItems)
      .values({ cartId: bagId, variantId, quantity: next });
  await touch(db, bagId);
  return { kind: "added", quantity: next, limited: next < inBag + asked };
}

/** Sets a line's quantity within stock and the per-piece limit; 0 removes the line. */
export async function setLineQuantity(
  db: Database,
  bagId: string,
  lineId: string,
  quantity: number,
): Promise<void> {
  const [line] = await db
    .select({ variantId: s.cartItems.variantId })
    .from(s.cartItems)
    .where(and(eq(s.cartItems.id, lineId), eq(s.cartItems.cartId, bagId)));
  if (!line) return;
  if (!Number.isFinite(quantity) || quantity <= 0)
    return removeLine(db, bagId, lineId);
  const available =
    (await availableStock(db, [line.variantId])).get(line.variantId) ?? 0;
  const next = Math.min(
    Math.floor(quantity),
    MAX_PER_LINE,
    Math.max(available, 1),
  );
  await db
    .update(s.cartItems)
    .set({ quantity: next })
    .where(eq(s.cartItems.id, lineId));
  await touch(db, bagId);
}

export async function removeLine(
  db: Database,
  bagId: string,
  lineId: string,
): Promise<void> {
  await db
    .delete(s.cartItems)
    .where(and(eq(s.cartItems.id, lineId), eq(s.cartItems.cartId, bagId)));
  await touch(db, bagId);
}

async function touch(db: Database, bagId: string) {
  await db
    .update(s.carts)
    .set({ updatedAt: sql`now()` })
    .where(eq(s.carts.id, bagId));
}

/**
 * At sign-in: a guest bag becomes the customer's. If the customer already had a bag, the guest's
 * pieces are added to it (within stock and the per-piece limit) and the guest bag is closed.
 */
export async function adoptBag(
  db: Database,
  guestBagId: string,
  userId: string,
): Promise<string> {
  const existing = await findBag(db, { userId, tokenHash: null });
  if (!existing) {
    await db
      .update(s.carts)
      .set({ userId, tokenHash: null })
      .where(eq(s.carts.id, guestBagId));
    return guestBagId;
  }
  if (existing === guestBagId) return existing;
  const lines = await db
    .select()
    .from(s.cartItems)
    .where(eq(s.cartItems.cartId, guestBagId));
  for (const line of lines)
    await addToBag(db, existing, line.variantId, line.quantity);
  // Kept for the record, owned by the customer it was merged into (a bag always has an owner).
  await db
    .update(s.carts)
    .set({ status: "merged", userId, tokenHash: null })
    .where(eq(s.carts.id, guestBagId));
  return existing;
}

/**
 * Brings the bag in line with the stock before it is shown: a quantity above what is left is lowered.
 * Lines with nothing left stay, marked unavailable, so the shopper sees what happened.
 * Returns the lines that were lowered.
 */
export async function reconcileBag(
  db: Database,
  bagId: string,
): Promise<string[]> {
  const lines = await db
    .select({
      id: s.cartItems.id,
      variantId: s.cartItems.variantId,
      quantity: s.cartItems.quantity,
    })
    .from(s.cartItems)
    .where(eq(s.cartItems.cartId, bagId));
  const stock = await availableStock(
    db,
    lines.map((l) => l.variantId),
  );
  const lowered: string[] = [];
  for (const line of lines) {
    const available = stock.get(line.variantId) ?? 0;
    if (available > 0 && line.quantity > available) {
      await db
        .update(s.cartItems)
        .set({ quantity: available })
        .where(eq(s.cartItems.id, line.id));
      lowered.push(line.id);
    }
  }
  return lowered;
}

export type BagLine = {
  id: string;
  variantId: string;
  sku: string;
  title: string;
  href: string;
  options: string;
  image: { src: string; alt: string; width: number; height: number } | null;
  quantity: number;
  /** Most that can be chosen for this line now. */
  maxQuantity: number;
  /** Fewer are left than the bag asked for: the quantity shown is what is left. */
  lowered: boolean;
  price: ShelfPrice | null;
  lineMinor: number;
  status: "ok" | "unavailable";
};

export type BagView = {
  id: string;
  lines: BagLine[];
  currency: CurrencyCode;
  subtotalMinor: number;
  /** Pieces counted in the subtotal. */
  count: number;
  /** True when the bag had to be priced in shekels because a piece has no price in the chosen currency. */
  shownInBase: boolean;
  /** True when some prices were converted at the store's rate rather than set by the owner. */
  converted: boolean;
  ready: boolean;
};

export async function viewBag(
  db: Database,
  bagId: string,
  locale: Locale,
  display: CurrencyCode,
): Promise<BagView> {
  const lines = await db
    .select({
      id: s.cartItems.id,
      variantId: s.cartItems.variantId,
      quantity: s.cartItems.quantity,
    })
    .from(s.cartItems)
    .where(eq(s.cartItems.cartId, bagId))
    .orderBy(asc(s.cartItems.createdAt));
  const variantIds = lines.map((l) => l.variantId);
  if (variantIds.length === 0) {
    return {
      id: bagId,
      lines: [],
      currency: display,
      subtotalMinor: 0,
      count: 0,
      shownInBase: false,
      converted: false,
      ready: false,
    };
  }
  const variants = await db
    .select({
      id: s.productVariants.id,
      sku: s.productVariants.sku,
      productId: s.productVariants.productId,
    })
    .from(s.productVariants)
    .where(inArray(s.productVariants.id, variantIds));
  const productIds = [...new Set(variants.map((v) => v.productId))];
  const [translations, prices, values, images, stock, sellable, rate] =
    await Promise.all([
      db
        .select()
        .from(s.productTranslations)
        .where(
          and(
            inArray(s.productTranslations.productId, productIds),
            inArray(s.productTranslations.locale, [
              ...new Set([locale, defaultLocale]),
            ]),
          ),
        ),
      db
        .select()
        .from(s.variantPrices)
        .where(inArray(s.variantPrices.variantId, variantIds)),
      db
        .select({
          variantId: s.variantAttributeValues.variantId,
          attribute: s.attributes.code,
          code: s.attributeValues.code,
          name: s.attributeValues.name,
          sort: s.attributes.sort,
        })
        .from(s.variantAttributeValues)
        .innerJoin(
          s.attributeValues,
          eq(s.attributeValues.id, s.variantAttributeValues.attributeValueId),
        )
        .innerJoin(
          s.attributes,
          eq(s.attributes.id, s.attributeValues.attributeId),
        )
        .where(inArray(s.variantAttributeValues.variantId, variantIds)),
      db
        .select()
        .from(s.productImages)
        .where(
          and(
            inArray(s.productImages.productId, productIds),
            eq(s.productImages.mediaType, "image"),
          ),
        )
        .orderBy(asc(s.productImages.sort)),
      availableStock(db, variantIds),
      sellableVariants(db, variantIds),
      exchangeRateFor(db, display),
    ]);

  // Image variants may be any variant with the same look: load their visual values too.
  const imageVariantIds = [
    ...new Set(
      images
        .map((i) => i.variantId)
        .filter((id): id is string => id != null && !variantIds.includes(id)),
    ),
  ];
  const imageValues = imageVariantIds.length
    ? await db
        .select({
          variantId: s.variantAttributeValues.variantId,
          attribute: s.attributes.code,
          code: s.attributeValues.code,
        })
        .from(s.variantAttributeValues)
        .innerJoin(
          s.attributeValues,
          eq(s.attributeValues.id, s.variantAttributeValues.attributeValueId),
        )
        .innerJoin(
          s.attributes,
          eq(s.attributes.id, s.attributeValues.attributeId),
        )
        .where(inArray(s.variantAttributeValues.variantId, imageVariantIds))
    : [];
  const valueCode = (variantId: string | null, attribute: string) =>
    [...values, ...imageValues].find(
      (row) => row.variantId === variantId && row.attribute === attribute,
    )?.code;

  const now = new Date();
  const priceIn = (variantId: string, currency: CurrencyCode) =>
    resolveShelfPrice(
      prices.filter((row) => row.variantId === variantId),
      currency,
      currency === display ? rate : null,
      now,
    );
  // One currency for the whole bag: the chosen one if every piece has a price in it, else shekels.
  const shownInBase =
    display !== baseCurrency &&
    variantIds.some((id) => priceIn(id, display)?.currency !== display);
  const currency = shownInBase ? baseCurrency : display;

  const out: BagLine[] = lines.map((line) => {
    const variant = variants.find((v) => v.id === line.variantId)!;
    const text =
      translations.find(
        (t) => t.productId === variant.productId && t.locale === locale,
      ) ?? translations.find((t) => t.productId === variant.productId);
    const own = values
      .filter((v) => v.variantId === line.variantId)
      .sort((a, b) => a.sort - b.sort);
    const productImages = images.filter(
      (i) => i.productId === variant.productId,
    );
    const looksAlike = (imageVariant: string | null) =>
      imageVariant != null &&
      ["metal", "color"].every(
        (a) => valueCode(imageVariant, a) === valueCode(line.variantId, a),
      );
    const image =
      productImages.find((i) => i.variantId === line.variantId) ??
      productImages.find((i) => looksAlike(i.variantId)) ??
      productImages[0];
    const available = stock.get(line.variantId) ?? 0;
    const status: BagLine["status"] =
      sellable.has(line.variantId) && available > 0 ? "ok" : "unavailable";
    const price = status === "ok" ? priceIn(line.variantId, currency) : null;
    // Shown without changing the bag: a page view never writes. Checkout and any change save it.
    const quantity =
      status === "ok"
        ? Math.min(line.quantity, available, MAX_PER_LINE)
        : line.quantity;
    return {
      id: line.id,
      variantId: line.variantId,
      sku: variant.sku,
      title: text?.title ?? variant.sku,
      href: text
        ? `${productPath(locale, text.slug)}?variant=${encodeURIComponent(variant.sku)}`
        : "#",
      options: own
        .map((v) => pick(v.name, locale))
        .join(locale === "ar" ? "، " : ", "),
      image: image
        ? {
            src: imageSrc(image.storageKey),
            alt: pick(image.alt, locale),
            width: image.width,
            height: image.height,
          }
        : null,
      quantity,
      maxQuantity:
        status === "ok" ? Math.min(MAX_PER_LINE, available) : line.quantity,
      lowered: status === "ok" && quantity < line.quantity,
      price,
      lineMinor: price ? payableMinor(price) * quantity : 0,
      status,
    };
  });
  const counted = out.filter((l) => l.status === "ok");
  return {
    id: bagId,
    lines: out,
    currency,
    subtotalMinor: counted.reduce((sum, l) => sum + l.lineMinor, 0),
    count: counted.reduce((sum, l) => sum + l.quantity, 0),
    shownInBase,
    converted: counted.some((l) => l.price?.converted),
    ready: counted.length > 0 && counted.length === out.length,
  };
}

export async function bagPieceCount(
  db: Database,
  bagId: string,
): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`coalesce(sum(${s.cartItems.quantity}), 0)::int` })
    .from(s.cartItems)
    .where(eq(s.cartItems.cartId, bagId));
  return row?.n ?? 0;
}

/**
 * A guest bag opened from its reminder link in another browser: the bag answers to that browser's
 * new token from now on, and the bag that browser had is poured into it and closed.
 */
export async function takeOverGuestBag(
  db: Database,
  bagId: string,
  browserBagId: string | null,
  tokenHash: string,
): Promise<void> {
  await db
    .update(s.carts)
    .set({ tokenHash, updatedAt: new Date() })
    .where(and(eq(s.carts.id, bagId), isNull(s.carts.userId)));
  if (!browserBagId || browserBagId === bagId) return;
  const lines = await db
    .select()
    .from(s.cartItems)
    .where(eq(s.cartItems.cartId, browserBagId));
  for (const line of lines)
    await addToBag(db, bagId, line.variantId, line.quantity);
  await db
    .update(s.carts)
    .set({ status: "abandoned" })
    .where(eq(s.carts.id, browserBagId));
}
