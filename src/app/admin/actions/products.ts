"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { taxClasses } from "@/db/schema/catalog";
import { isLocale, locales, type Locale } from "@/i18n/config";
import { guarded } from "@/lib/admin/guard";
import {
  flag,
  israelTime,
  list,
  moneyMinor,
  optional,
  text,
  wholeNumber,
} from "@/lib/admin/parse";
import {
  CatalogRefused,
  createProduct,
  deleteProduct,
  deleteVariant,
  moveProductImage,
  removeProductImage,
  saveProductDetails,
  saveProductText,
  saveVariant,
  setProductCategories,
  setProductFacts,
  setProductStatus,
  setProductTags,
  updateProductImage,
  type PriceInput,
  type ProductStatus,
  type TaxClass,
} from "@/lib/admin/products";
import type { FormState } from "@/lib/forms";
import { currencyCodes } from "@/lib/money/currencies";
import { can } from "@/lib/staff/core";
import { staffWith } from "@/lib/staff/session";

export async function createProductAction(
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  let id = "";
  const result = await guarded("products.edit", async (member) => {
    id = await createProduct(
      await getDb(),
      {
        title: text(formData, "title"),
        sku: text(formData, "sku"),
        categoryId: optional(formData, "categoryId"),
      },
      member.id,
    );
  });
  if (result.status === "error")
    return {
      ...result,
      values: { title: text(formData, "title"), sku: text(formData, "sku") },
    };
  redirect(`/admin/products/${id}?created=1`);
}

export async function saveDetailsAction(
  productId: string,
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  return guarded("products.edit", async (member) => {
    const taxClass = text(formData, "taxClass") as TaxClass;
    if (!taxClasses.includes(taxClass))
      throw new CatalogRefused("Choose a tax class.");
    await saveProductDetails(
      await getDb(),
      productId,
      {
        sku: text(formData, "sku"),
        barcode: optional(formData, "barcode"),
        isFeatured: flag(formData, "isFeatured"),
        isGiftable: flag(formData, "isGiftable"),
        countryOfOrigin: optional(formData, "countryOfOrigin"),
        hsCode: optional(formData, "hsCode"),
        taxClass,
        weightGrams: wholeNumber(formData, "weightGrams", "the weight", {
          optional: true,
          min: 1,
        }),
        lengthMm: wholeNumber(formData, "lengthMm", "the length", {
          optional: true,
          min: 1,
        }),
        widthMm: wholeNumber(formData, "widthMm", "the width", {
          optional: true,
          min: 1,
        }),
        heightMm: wholeNumber(formData, "heightMm", "the height", {
          optional: true,
          min: 1,
        }),
        lowStockThreshold: wholeNumber(
          formData,
          "lowStockThreshold",
          "the low-stock alert",
        )!,
      },
      member.id,
    );
    return "Details saved.";
  });
}

export async function saveTextAction(
  productId: string,
  locale: Locale,
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  return guarded("products.edit", async (member) => {
    if (!isLocale(locale)) throw new CatalogRefused("Unknown language.");
    await saveProductText(
      await getDb(),
      productId,
      locale,
      {
        title: text(formData, "title"),
        slug: text(formData, "slug"),
        subtitle: text(formData, "subtitle"),
        description: text(formData, "description"),
        materialsText: text(formData, "materialsText"),
        careText: text(formData, "careText"),
        seoTitle: text(formData, "seoTitle"),
        seoDescription: text(formData, "seoDescription"),
      },
      member.id,
    );
    return text(formData, "title")
      ? "Text saved."
      : "Text removed: the shop shows the English text in this language.";
  });
}

export async function saveCategoriesAction(
  productId: string,
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  return guarded("products.edit", async (member) => {
    const db = await getDb();
    await setProductCategories(
      db,
      productId,
      list(formData, "categoryId"),
      optional(formData, "primaryId"),
      member.id,
    );
    await setProductFacts(db, productId, list(formData, "factId"), member.id);
    await setProductTags(
      db,
      productId,
      text(formData, "tags").split(","),
      member.id,
    );
    return "Categories, facts and tags saved.";
  });
}

export async function setStatusAction(
  productId: string,
  status: ProductStatus,
  _state: FormState,
  _formData: FormData,
): Promise<FormState> {
  return guarded(
    status === "archived" ? "products.delete" : "products.edit",
    async (member) => {
      await setProductStatus(await getDb(), productId, status, member.id);
      return status === "active"
        ? "Published: the piece is in the shop."
        : status === "archived"
          ? "Archived: the piece left the shop. Its orders keep their details."
          : "Moved to drafts: the piece left the shop.";
    },
  );
}

export async function deleteProductAction(
  productId: string,
  _state: FormState,
  _formData: FormData,
): Promise<FormState> {
  const result = await guarded("products.delete", async (member) => {
    await deleteProduct(await getDb(), productId, member.id);
  });
  if (result.status === "error") return result;
  redirect("/admin/products?deleted=1");
}

function readPrices(formData: FormData): PriceInput[] {
  const prices: PriceInput[] = [];
  for (const currency of currencyCodes) {
    const price = moneyMinor(
      text(formData, `price_${currency}`),
      currency,
      `The ${currency} price`,
    );
    const sale = moneyMinor(
      text(formData, `sale_${currency}`),
      currency,
      `The ${currency} sale price`,
    );
    const starts = israelTime(
      text(formData, `saleStarts_${currency}`),
      `${currency} sale start`,
    );
    const ends = israelTime(
      text(formData, `saleEnds_${currency}`),
      `${currency} sale end`,
    );
    if (price === null) {
      if (sale !== null || starts || ends)
        throw new CatalogRefused(
          `Give the ${currency} price, or leave the ${currency} sale empty.`,
        );
      continue;
    }
    prices.push({
      currency,
      priceMinor: price,
      salePriceMinor: sale,
      saleStartsAt: starts,
      saleEndsAt: ends,
    });
  }
  return prices;
}

export async function saveVariantAction(
  productId: string,
  variantId: string | null,
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  let savedId = "";
  const result = await guarded("products.edit", async (member) => {
    const mayCost = can(member, "products.costs");
    savedId = await saveVariant(
      await getDb(),
      productId,
      variantId,
      {
        sku: text(formData, "sku"),
        barcode: optional(formData, "barcode"),
        costMinor: mayCost
          ? moneyMinor(text(formData, "cost"), "ILS", "The cost")
          : undefined,
        weightGrams: wholeNumber(formData, "weightGrams", "the weight", {
          optional: true,
          min: 1,
        }),
        isActive: flag(formData, "isActive"),
        isDefault: flag(formData, "isDefault"),
        optionValueIds: list(formData, "optionId"),
        prices: readPrices(formData),
      },
      member.id,
    );
    return "Variant saved.";
  });
  if (result.status === "done" && !variantId)
    redirect(`/admin/products/${productId}/variants/${savedId}?created=1`);
  return result;
}

export async function deleteVariantAction(
  productId: string,
  variantId: string,
  _state: FormState,
  _formData: FormData,
): Promise<FormState> {
  const result = await guarded("products.edit", async (member) => {
    await deleteVariant(await getDb(), variantId, member.id);
  });
  if (result.status === "error") return result;
  redirect(`/admin/products/${productId}?variantDeleted=1`);
}

export async function updateImageAction(
  imageId: string,
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  return guarded("products.edit", async (member) => {
    await updateProductImage(
      await getDb(),
      imageId,
      {
        alt: Object.fromEntries(
          locales.map((locale) => [locale, text(formData, `alt_${locale}`)]),
        ),
        variantId: optional(formData, "variantId"),
      },
      member.id,
    );
    return "Photo saved.";
  });
}

export async function removeImageAction(
  imageId: string,
  _state: FormState,
  _formData: FormData,
): Promise<FormState> {
  return guarded("products.edit", async (member) => {
    await removeProductImage(await getDb(), imageId, member.id);
    return "Photo removed.";
  });
}

/** For the "Move earlier/later" buttons: no message, the page simply shows the new order. */
export async function moveImageAction(
  imageId: string,
  direction: "up" | "down",
): Promise<void> {
  const member = await staffWith("products.edit");
  if (!member) return;
  await moveProductImage(await getDb(), imageId, direction);
  refresh();
}
