import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { storePageAction } from "@/app/admin/actions/content";
import { AdminForm, Check, Input, TextArea } from "@/components/admin/forms";
import {
  NoAccess,
  PageHeader,
  Panel,
  Pill,
  table,
} from "@/components/admin/ui";
import { getDb } from "@/db";
import { locales } from "@/i18n/config";
import { localizePath } from "@/i18n/negotiate";
import { allPages, isStorePageKind } from "@/lib/content/pages";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";
import { pageHints, pageNames } from "../names";

export const metadata: Metadata = { title: "Store page" };

const languages = {
  en: { name: "English", dir: "ltr" },
  ar: { name: "Arabic", dir: "rtl" },
  he: { name: "Hebrew", dir: "rtl" },
} as const;

export default async function StorePageEditor({
  params,
}: PageProps<"/admin/content/pages/[kind]">) {
  const member = await requireStaff();
  if (!can(member, "content.edit")) return <NoAccess what="store pages" />;
  const { kind } = await params;
  if (!isStorePageKind(kind)) notFound();
  const page = (await allPages(await getDb())).find(
    (row) => row.kind === kind,
  )!;
  return (
    <>
      <PageHeader
        title={pageNames[kind]}
        description={pageHints[kind]}
        back={{ href: "/admin/content/pages", label: "Store pages" }}
        actions={
          page.published ? (
            <span className="flex items-center gap-3">
              <Pill tone="emerald">Published</Pill>
              <Link
                href={localizePath(
                  "en",
                  kind === "about" ? "/about" : `/policies/${kind}`,
                )}
                className={table.link}
                target="_blank"
              >
                Open in the shop
              </Link>
            </span>
          ) : (
            <Pill>Not shown in the shop</Pill>
          )
        }
      />
      <AdminForm
        action={storePageAction.bind(null, kind)}
        submit="Save page"
        className="flex flex-col gap-6"
      >
        <p className="max-w-[70ch] text-sm text-taupe">
          Plain text: leave an empty line between paragraphs, start a line with
          &quot;## &quot; for a heading and with &quot;- &quot; for a list item.
          Leaving a language empty removes it.
        </p>
        <div className="grid gap-6 2xl:grid-cols-3">
          {locales.map((locale) => {
            const text = page.texts[locale];
            const { name, dir } = languages[locale];
            return (
              <Panel key={locale} title={name}>
                <Input
                  label="Title"
                  name={`title_${locale}`}
                  defaultValue={text?.title ?? ""}
                  maxLength={120}
                  dir={dir}
                  lang={locale}
                />
                <TextArea
                  label="Text"
                  name={`body_${locale}`}
                  defaultValue={text?.body ?? ""}
                  maxLength={60000}
                  rows={18}
                  dir={dir}
                  lang={locale}
                />
              </Panel>
            );
          })}
        </div>
        <Check
          name="publish"
          label="Published in the shop"
          hint="Shown in the footer in each language. Needs a title and text in all three."
          defaultChecked={page.published}
        />
      </AdminForm>
    </>
  );
}
