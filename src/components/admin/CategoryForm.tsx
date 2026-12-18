import { saveCategoryAction } from "@/app/admin/actions/categories";
import {
  AdminForm,
  Check,
  Input,
  Select,
  TextArea,
} from "@/components/admin/forms";
import { Panel } from "@/components/admin/ui";
import { localeDirection, locales } from "@/i18n/config";
import type { CategoryListing } from "@/lib/admin/categories";

const languageName = { en: "English", ar: "Arabic", he: "Hebrew" } as const;

export function CategoryForm({
  category,
  all,
  edit,
}: {
  category: CategoryListing | null;
  all: CategoryListing[];
  edit: boolean;
}) {
  return (
    <AdminForm
      action={saveCategoryAction.bind(null, category?.id ?? null)}
      submit={category ? "Save category" : "Create category"}
      disabled={!edit}
      className="flex flex-col gap-6"
    >
      <Panel title="Place in the menu">
        <div className="grid gap-4 md:grid-cols-3">
          <Input
            label="Code"
            name="code"
            defaultValue={category?.code ?? ""}
            hint="For reports and imports, for example rings. Lowercase, no spaces."
            maxLength={40}
            spellCheck={false}
          />
          <Select
            label="Inside"
            name="parentId"
            defaultValue={category?.parentId ?? ""}
            options={[
              { value: "", label: "Top of the menu" },
              ...all
                .filter((row) => row.id !== category?.id)
                .map((row) => ({
                  value: row.id,
                  label: row.texts.en?.name ?? row.code,
                })),
            ]}
          />
          <Input
            label="Position"
            name="sort"
            inputMode="numeric"
            defaultValue={String(category?.sort ?? 0)}
            hint="Lower numbers come first."
          />
        </div>
        <Check
          name="isActive"
          label="Shown in the shop"
          defaultChecked={category?.isActive ?? true}
        />
      </Panel>
      <div className="grid gap-6 2xl:grid-cols-3">
        {locales.map((locale) => {
          const text = category?.texts[locale];
          return (
            <Panel
              key={locale}
              title={languageName[locale]}
              description={
                locale === "en"
                  ? "Required."
                  : "Leave the name empty to show the English name."
              }
            >
              <div
                lang={locale}
                dir={localeDirection[locale]}
                className="flex flex-col gap-4"
              >
                <Input
                  label="Name"
                  name={`name_${locale}`}
                  defaultValue={text?.name ?? ""}
                  maxLength={80}
                />
                <Input
                  label="Web address"
                  name={`slug_${locale}`}
                  dir="ltr"
                  defaultValue={text?.slug ?? ""}
                  hint="Lowercase Latin letters, numbers and dashes."
                  maxLength={80}
                />
                <TextArea
                  label="Introduction"
                  name={`description_${locale}`}
                  defaultValue={text?.description ?? ""}
                  rows={3}
                  maxLength={2000}
                />
                <Input
                  label="Search engine title"
                  name={`seoTitle_${locale}`}
                  defaultValue={text?.seoTitle ?? ""}
                  maxLength={70}
                />
                <TextArea
                  label="Search engine description"
                  name={`seoDescription_${locale}`}
                  defaultValue={text?.seoDescription ?? ""}
                  rows={2}
                  maxLength={170}
                />
              </div>
            </Panel>
          );
        })}
      </div>
    </AdminForm>
  );
}
