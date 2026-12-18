import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  deleteProductAction,
  moveImageAction,
  removeImageAction,
  saveCategoriesAction,
  saveDetailsAction,
  saveTextAction,
  setStatusAction,
  updateImageAction,
} from "@/app/admin/actions/products";
import {
  AdminForm,
  Check,
  Input,
  Select,
  TextArea,
} from "@/components/admin/forms";
import { PhotoUploader } from "@/components/admin/PhotoUploader";
import {
  Empty,
  NoAccess,
  PageHeader,
  Panel,
  Pill,
  productStatusTone,
  table,
} from "@/components/admin/ui";
import { buttonClasses } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { getDb } from "@/db";
import { taxClasses } from "@/db/schema/catalog";
import { localeDirection, locales } from "@/i18n/config";
import { money, words } from "@/lib/admin/format";
import {
  catalogChoices,
  loadProductEditor,
  publishProblems,
} from "@/lib/admin/products";
import { imageSrc } from "@/lib/catalog/shared";
import { cn } from "@/lib/cn";
import { countryName } from "@/lib/geo/names";
import { baseCurrency, currencyCodes } from "@/lib/money/currencies";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Edit piece" };

const languageName = { en: "English", ar: "Arabic", he: "Hebrew" } as const;

export default async function ProductEditorPage({
  params,
  searchParams,
}: PageProps<"/admin/products/[id]">) {
  const member = await requireStaff();
  if (!can(member, "products.view")) return <NoAccess what="products" />;
  const { id } = await params;
  const query = await searchParams;
  const db = await getDb();
  const editor = await loadProductEditor(db, id);
  if (!editor) notFound();
  const [choices, problems] = await Promise.all([
    catalogChoices(db),
    publishProblems(db, id),
  ]);
  const { product, texts, variants, images } = editor;
  const edit = can(member, "products.edit");
  const remove = can(member, "products.delete");
  const costs = can(member, "products.costs");
  const title = texts.en?.title ?? product.sku;
  const valueName = new Map(
    choices.attributes.flatMap((attribute) =>
      attribute.values.map((value) => [
        value.id,
        { attribute: attribute.name.en, value: value.name.en },
      ]),
    ),
  );
  const optionText = (ids: string[]) =>
    ids
      .map((valueId) => valueName.get(valueId))
      .filter(Boolean)
      .map((name) => `${name!.attribute}: ${name!.value}`)
      .join(", ") || "No options";
  const facts = choices.attributes.filter(
    (attribute) => !attribute.isVariantOption,
  );

  return (
    <>
      <PageHeader
        title={title}
        back={{ href: "/admin/products", label: "All products" }}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span>{product.sku}</span>
            <Pill tone={productStatusTone[product.status]}>
              {words(product.status)}
            </Pill>
            {editor.sold && <span>Has been ordered</span>}
          </span>
        }
        actions={
          product.status === "active" && texts.en ? (
            <Link
              href={`/en/product/${texts.en.slug}`}
              className={buttonClasses("outline", "sm")}
              target="_blank"
            >
              View in the shop
            </Link>
          ) : null
        }
      />
      {query.created && (
        <Notice tone="emerald">
          Draft created. Add its text, photos and a price, then publish it.
        </Notice>
      )}
      {query.variantDeleted && (
        <Notice tone="emerald">The variant was deleted.</Notice>
      )}
      {!edit && (
        <Notice tone="sapphire">
          Your role lets you see this piece but not change it.
        </Notice>
      )}

      <nav
        aria-label="Sections"
        className="flex flex-wrap gap-x-5 gap-y-1 text-sm"
      >
        {[
          ["#shop", "In the shop"],
          ["#photos", "Photos"],
          ["#variants", "Variants and prices"],
          ["#text", "Text"],
          ["#sorting", "Categories and tags"],
          ["#details", "Details"],
        ].map(([href, label]) => (
          <a key={href} href={href} className={table.link}>
            {label}
          </a>
        ))}
      </nav>

      <Panel
        id="shop"
        title="In the shop"
        description={
          product.status === "active"
            ? "This piece is in the shop."
            : product.status === "archived"
              ? "Archived: out of the shop. Orders keep their details."
              : "A draft: only staff can see it."
        }
      >
        {product.status !== "active" && problems.length > 0 && (
          <div className="flex flex-col gap-2">
            <p className="text-[0.9375rem]">Before it can be published:</p>
            <ul className="list-disc ps-5 text-[0.9375rem] text-taupe">
              {problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          </div>
        )}
        {product.status === "active" && (!texts.ar || !texts.he) && (
          <Notice tone="topaz">
            {[!texts.ar && "Arabic", !texts.he && "Hebrew"]
              .filter(Boolean)
              .join(" and ")}{" "}
            text is missing: those shoppers see the English text.
          </Notice>
        )}
        <div className="flex flex-wrap gap-3">
          {product.status !== "active" && (
            <AdminForm
              action={setStatusAction.bind(null, id, "active")}
              submit="Publish"
              disabled={!edit || problems.length > 0}
            />
          )}
          {product.status !== "draft" && (
            <AdminForm
              action={setStatusAction.bind(null, id, "draft")}
              submit="Move to drafts"
              variant="outline"
              disabled={!edit}
            />
          )}
          {product.status !== "archived" && (
            <AdminForm
              action={setStatusAction.bind(null, id, "archived")}
              submit="Archive"
              variant="outline"
              confirm="Archiving takes the piece out of the shop. Its orders and reviews are kept, and you can bring it back from drafts."
              disabled={!remove}
            />
          )}
          {!editor.sold && (
            <AdminForm
              action={deleteProductAction.bind(null, id)}
              submit="Delete"
              variant="outline"
              confirm="Deleting removes the piece, its variants, photos and stock records for good. This cannot be undone."
              disabled={!remove}
            />
          )}
        </div>
      </Panel>

      <Panel
        id="photos"
        title="Photos"
        description="The first photo is the one the shop shows first. Describe each photo for customers who cannot see it."
      >
        {images.length === 0 ? (
          <Empty>No photos yet.</Empty>
        ) : (
          <ol className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
            {images.map((image, index) => (
              <li
                key={image.id}
                className="flex flex-col gap-3 border border-line bg-pearl p-3"
              >
                <div className="flex gap-3">
                  <Image
                    src={imageSrc(image.storageKey)}
                    alt={image.alt.en ?? ""}
                    width={120}
                    height={150}
                    className="h-[150px] w-[120px] shrink-0 bg-sand object-cover"
                  />
                  <div className="flex flex-col gap-2 text-sm">
                    <span className="text-taupe">
                      Photo {index + 1}, {image.width}×{image.height}
                    </span>
                    {edit && (
                      <div className="flex flex-col items-start gap-1">
                        {index > 0 && (
                          <form
                            action={moveImageAction.bind(null, image.id, "up")}
                          >
                            <button type="submit" className={table.link}>
                              Move earlier
                            </button>
                          </form>
                        )}
                        {index < images.length - 1 && (
                          <form
                            action={moveImageAction.bind(
                              null,
                              image.id,
                              "down",
                            )}
                          >
                            <button type="submit" className={table.link}>
                              Move later
                            </button>
                          </form>
                        )}
                      </div>
                    )}
                  </div>
                </div>
                <AdminForm
                  action={updateImageAction.bind(null, image.id)}
                  submit="Save photo"
                  variant="outline"
                  disabled={!edit}
                >
                  {locales.map((locale) => (
                    <Input
                      key={locale}
                      label={`Description (${languageName[locale]})`}
                      name={`alt_${locale}`}
                      defaultValue={image.alt[locale] ?? ""}
                      maxLength={200}
                      lang={locale}
                      dir={localeDirection[locale]}
                    />
                  ))}
                  {variants.length > 1 && (
                    <Select
                      label="Shows the variant"
                      name="variantId"
                      defaultValue={image.variantId ?? ""}
                      options={[
                        { value: "", label: "Every variant" },
                        ...variants.map((variant) => ({
                          value: variant.id,
                          label: `${variant.sku} (${optionText(variant.optionValueIds)})`,
                        })),
                      ]}
                    />
                  )}
                </AdminForm>
                {edit && (
                  <AdminForm
                    action={removeImageAction.bind(null, image.id)}
                    submit="Remove photo"
                    variant="quiet"
                    confirm="Remove this photo from the piece?"
                  />
                )}
              </li>
            ))}
          </ol>
        )}
        {edit && <PhotoUploader productId={id} />}
        <p className="text-sm text-taupe">
          Product videos come with the photo storage service planned for the
          launch phase: a video needs streaming that the database cannot
          provide.
        </p>
      </Panel>

      <Panel
        id="variants"
        title="Variants and prices"
        description={`Each size, metal or colour the customer can choose is a variant, with its own code, stock and prices. Prices in a currency left empty are converted from ${baseCurrency} at the latest exchange rate.`}
        actions={
          edit ? (
            <Link
              href={`/admin/products/${id}/variants/new`}
              className={buttonClasses("outline", "sm")}
            >
              Add a variant
            </Link>
          ) : null
        }
      >
        <div className={table.wrap}>
          <table className={table.table}>
            <thead className={table.head}>
              <tr>
                <th className={table.th}>Variant</th>
                {currencyCodes.map((currency) => (
                  <th key={currency} className={cn(table.th, "text-right")}>
                    {currency}
                  </th>
                ))}
                {costs && (
                  <th className={cn(table.th, "text-right")}>
                    Cost and margin
                  </th>
                )}
                <th className={cn(table.th, "text-right")}>On hand</th>
                <th className={cn(table.th, "text-right")}>Held</th>
              </tr>
            </thead>
            <tbody>
              {variants.map((variant) => {
                const base = variant.prices.find(
                  (price) => price.currencyCode === baseCurrency,
                );
                const margin =
                  base && variant.costMinor !== null
                    ? Math.round(
                        ((base.priceMinor - variant.costMinor) /
                          base.priceMinor) *
                          100,
                      )
                    : null;
                return (
                  <tr key={variant.id} className={table.row}>
                    <td className={table.td}>
                      <Link
                        href={`/admin/products/${id}/variants/${variant.id}`}
                        className={table.link}
                      >
                        {variant.sku}
                      </Link>
                      <span className="block text-sm text-taupe">
                        {optionText(variant.optionValueIds)}
                      </span>
                      <span className="mt-1 flex gap-1.5">
                        {variant.isDefault && <Pill>Shown first</Pill>}
                        {!variant.isActive && <Pill tone="topaz">Off</Pill>}
                      </span>
                    </td>
                    {currencyCodes.map((currency) => {
                      const price = variant.prices.find(
                        (row) => row.currencyCode === currency,
                      );
                      return (
                        <td key={currency} className={table.num}>
                          {price ? (
                            <>
                              {money(price.priceMinor, currency)}
                              {price.salePriceMinor !== null && (
                                <span className="block text-sm text-garnet">
                                  Sale {money(price.salePriceMinor, currency)}
                                </span>
                              )}
                            </>
                          ) : (
                            <span className="text-taupe">Converted</span>
                          )}
                        </td>
                      );
                    })}
                    {costs && (
                      <td className={table.num}>
                        {variant.costMinor === null ? (
                          <span className="text-taupe">Not set</span>
                        ) : (
                          <>
                            {money(variant.costMinor, baseCurrency)}
                            {margin !== null && (
                              <span className="block text-sm text-taupe">
                                {margin}% margin
                              </span>
                            )}
                          </>
                        )}
                      </td>
                    )}
                    <td className={table.num}>{variant.onHand}</td>
                    <td className={table.num}>{variant.reserved}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-sm text-taupe">
          Stock is changed on the{" "}
          <Link
            href={`/admin/inventory?q=${encodeURIComponent(product.sku)}`}
            className={table.link}
          >
            Inventory
          </Link>{" "}
          page, so every change is recorded with its reason. Held pieces are
          waiting for unpaid orders.
        </p>
      </Panel>

      <section id="text" className="flex flex-col gap-4">
        <h2 className="font-sans text-base font-medium">Text</h2>
        <div className="grid gap-6 2xl:grid-cols-3">
          {locales.map((locale) => {
            const row = texts[locale];
            return (
              <Panel
                key={locale}
                title={languageName[locale]}
                description={
                  locale === "en"
                    ? "Required. The shop falls back to it when another language is missing."
                    : "Leave the name empty to show the English text in this language."
                }
              >
                <AdminForm
                  action={saveTextAction.bind(null, id, locale)}
                  submit={`Save ${languageName[locale]} text`}
                  disabled={!edit}
                >
                  <div
                    lang={locale}
                    dir={localeDirection[locale]}
                    className="flex flex-col gap-4"
                  >
                    <Input
                      label="Name"
                      name="title"
                      defaultValue={row?.title ?? ""}
                      maxLength={140}
                    />
                    <Input
                      label="Web address"
                      name="slug"
                      dir="ltr"
                      defaultValue={row?.slug ?? ""}
                      hint="Lowercase Latin letters, numbers and dashes. Made from the name when left empty."
                      maxLength={80}
                    />
                    <Input
                      label="Short line under the name"
                      name="subtitle"
                      defaultValue={row?.subtitle ?? ""}
                      maxLength={200}
                    />
                    <TextArea
                      label="Description"
                      name="description"
                      defaultValue={row?.description ?? ""}
                      rows={5}
                      maxLength={5000}
                    />
                    <TextArea
                      label="Materials"
                      name="materialsText"
                      defaultValue={row?.materialsText ?? ""}
                      rows={3}
                      maxLength={2000}
                    />
                    <TextArea
                      label="Care"
                      name="careText"
                      defaultValue={row?.careText ?? ""}
                      rows={3}
                      maxLength={2000}
                    />
                    <Input
                      label="Search engine title"
                      name="seoTitle"
                      defaultValue={row?.seoTitle ?? ""}
                      hint="Up to 70 characters. The name is used when empty."
                      maxLength={70}
                    />
                    <TextArea
                      label="Search engine description"
                      name="seoDescription"
                      defaultValue={row?.seoDescription ?? ""}
                      hint="Up to 170 characters."
                      rows={2}
                      maxLength={170}
                    />
                  </div>
                </AdminForm>
              </Panel>
            );
          })}
        </div>
      </section>

      <Panel
        id="sorting"
        title="Categories, facts and tags"
        description="Categories place the piece in the shop's menu; facts feed the shop's filters."
      >
        <AdminForm
          action={saveCategoriesAction.bind(null, id)}
          submit="Save categories, facts and tags"
          disabled={!edit}
        >
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">Categories</legend>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {choices.categories.map((category) => (
                <Check
                  key={category.id}
                  name="categoryId"
                  value={category.id}
                  defaultChecked={editor.categoryIds.includes(category.id)}
                  label={
                    <>
                      {category.parentId ? `– ${category.name}` : category.name}
                      {!category.isActive && (
                        <span className="text-taupe"> (hidden)</span>
                      )}
                    </>
                  }
                />
              ))}
            </div>
          </fieldset>
          <Select
            label="Main category"
            name="primaryId"
            hint="Where the piece belongs in the menu and in reports. One of the ticked categories."
            defaultValue={editor.primaryCategoryId ?? ""}
            options={[
              { value: "", label: "The first ticked category" },
              ...choices.categories.map((category) => ({
                value: category.id,
                label: category.name,
              })),
            ]}
            className="max-w-sm"
          />
          {facts.map((attribute) => (
            <fieldset key={attribute.id} className="flex flex-col gap-2">
              <legend className="mb-2 text-sm font-medium">
                {attribute.name.en}
              </legend>
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                {attribute.values.map((value) => (
                  <Check
                    key={value.id}
                    name="factId"
                    value={value.id}
                    defaultChecked={editor.factValueIds.includes(value.id)}
                    label={value.name.en}
                  />
                ))}
              </div>
            </fieldset>
          ))}
          <Input
            label="Tags"
            name="tags"
            defaultValue={editor.tags.join(", ")}
            hint="Separated by commas, for example: gift, bridal. Used for collections."
            className="max-w-xl"
          />
        </AdminForm>
      </Panel>

      <Panel
        id="details"
        title="Details"
        description="Codes, customs facts and the parcel size used for shipping quotes."
      >
        <AdminForm
          action={saveDetailsAction.bind(null, id)}
          submit="Save details"
          disabled={!edit}
        >
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            <Input
              label="Product code (SKU)"
              name="sku"
              defaultValue={product.sku}
              maxLength={48}
            />
            <Input
              label="Barcode"
              name="barcode"
              defaultValue={product.barcode ?? ""}
              maxLength={32}
            />
            <Input
              label="Low-stock alert at"
              name="lowStockThreshold"
              inputMode="numeric"
              defaultValue={String(product.lowStockThreshold)}
              hint="Pieces free to sell, per variant."
            />
            <Select
              label="Made in"
              name="countryOfOrigin"
              defaultValue={product.countryOfOrigin ?? ""}
              hint="Needed on customs forms for parcels abroad."
              options={[
                { value: "", label: "Not set" },
                ...choices.countries
                  .map((code) => ({
                    value: code,
                    label: countryName(code, "en"),
                  }))
                  .sort((a, b) => a.label.localeCompare(b.label)),
              ]}
            />
            <Input
              label="Customs (HS) code"
              name="hsCode"
              defaultValue={product.hsCode ?? ""}
              inputMode="numeric"
              hint="6 to 10 digits, for example 711311 for silver jewellery."
              maxLength={10}
            />
            <Select
              label="Tax class"
              name="taxClass"
              defaultValue={product.taxClass}
              hint="Tax rules themselves arrive in phase G."
              options={taxClasses.map((value) => ({
                value,
                label: words(value),
              }))}
            />
            <Input
              label="Weight (grams)"
              name="weightGrams"
              inputMode="numeric"
              defaultValue={product.weightGrams?.toString() ?? ""}
            />
            <Input
              label="Length (mm)"
              name="lengthMm"
              inputMode="numeric"
              defaultValue={product.lengthMm?.toString() ?? ""}
            />
            <Input
              label="Width (mm)"
              name="widthMm"
              inputMode="numeric"
              defaultValue={product.widthMm?.toString() ?? ""}
            />
            <Input
              label="Height (mm)"
              name="heightMm"
              inputMode="numeric"
              defaultValue={product.heightMm?.toString() ?? ""}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Check
              name="isFeatured"
              label="Featured on the home page"
              defaultChecked={product.isFeatured}
            />
            <Check
              name="isGiftable"
              label="Can be gift wrapped"
              defaultChecked={product.isGiftable}
            />
          </div>
        </AdminForm>
      </Panel>
    </>
  );
}
