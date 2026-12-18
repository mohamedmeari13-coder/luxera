import type { Metadata } from "next";
import { ImportForm } from "@/components/admin/ImportForm";
import { NoAccess, PageHeader, Panel } from "@/components/admin/ui";
import { buttonClasses } from "@/components/ui/Button";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Import or export products" };

export default async function ImportPage() {
  const member = await requireStaff();
  if (!can(member, "products.view")) return <NoAccess what="products" />;
  return (
    <>
      <PageHeader
        title="Import or export products"
        back={{ href: "/admin/products", label: "All products" }}
        description="A spreadsheet with one row per variant. Export it, change it in Excel, Numbers or Google Sheets, save it as CSV and import it back."
      />
      <div className="grid gap-6 xl:grid-cols-2">
        <Panel
          title="Export"
          description={`Every piece and variant with its names, descriptions, category, options, prices${can(member, "products.costs") ? ", cost" : ""} and stock.`}
        >
          <a
            href="/admin/products-export"
            className={buttonClasses("outline", "sm", "w-fit")}
            download
          >
            Download products.csv
          </a>
        </Panel>
        {can(member, "products.edit") && (
          <Panel
            title="Import"
            description="Rows are matched by variant_sku. A new variant_sku adds a variant; a new product_sku adds a piece, as a draft. Empty cells in the name and description columns leave the text as it is; price columns are taken as written. Check the file first: nothing changes until you press Import, and if any row has a problem, nothing is saved."
          >
            <ImportForm />
          </Panel>
        )}
      </div>
      <Panel title="Columns">
        <dl className="grid gap-x-6 gap-y-2 text-[0.9375rem] md:grid-cols-[12rem_1fr]">
          <dt className="font-medium">product_sku, variant_sku</dt>
          <dd className="text-taupe">
            The piece&apos;s code and the variant&apos;s code. Required.
          </dd>
          <dt className="font-medium">title_en, title_ar, title_he</dt>
          <dd className="text-taupe">Names. A new piece needs title_en.</dd>
          <dt className="font-medium">description_…</dt>
          <dd className="text-taupe">Descriptions in each language.</dd>
          <dt className="font-medium">category</dt>
          <dd className="text-taupe">
            The main category&apos;s code, as on the Categories page (for
            example rings).
          </dd>
          <dt className="font-medium">options</dt>
          <dd className="text-taupe">
            Code=value pairs separated by semicolons, for example
            metal=silver_925; ring_size=eu_52.
          </dd>
          <dt className="font-medium">price_ILS … sale_price_USD</dt>
          <dd className="text-taupe">
            Amounts such as 490 or 490.50, without currency signs. price_ILS is
            required; an empty price in another currency means it is converted
            from ILS.
          </dd>
          <dt className="font-medium">cost_ILS</dt>
          <dd className="text-taupe">
            What one piece cost. Only for roles that may see costs.
          </dd>
          <dt className="font-medium">stock</dt>
          <dd className="text-taupe">
            Pieces on hand at the main location. A change is recorded as a count
            correction.
          </dd>
          <dt className="font-medium">status</dt>
          <dd className="text-taupe">
            Exported for reference only; publish pieces from their page.
          </dd>
        </dl>
      </Panel>
    </>
  );
}
