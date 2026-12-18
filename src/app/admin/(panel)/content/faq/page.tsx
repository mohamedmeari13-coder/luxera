import type { Metadata } from "next";
import Link from "next/link";
import { deleteFaqAction, saveFaqAction } from "@/app/admin/actions/content";
import { FaqForm } from "@/components/admin/ContentForms";
import { faqTopicNames } from "@/components/admin/content-names";
import { AdminForm } from "@/components/admin/forms";
import {
  Empty,
  NoAccess,
  PageHeader,
  Panel,
  Pill,
  table,
} from "@/components/admin/ui";
import { getDb } from "@/db";
import { localizePath } from "@/i18n/negotiate";
import { adminFaq } from "@/lib/content/faq";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Questions and answers" };

const languageNames = { en: "English", ar: "Arabic", he: "Hebrew" } as const;
const empty = { question: "", answer: "" };

export default async function FaqPage() {
  const member = await requireStaff();
  if (!can(member, "content.edit"))
    return <NoAccess what="questions and answers" />;
  const items = await adminFaq(await getDb());
  return (
    <>
      <PageHeader
        title="Questions and answers"
        description="The shop's FAQ page, grouped by topic. A question shows in each language it is written in, once published. Answers are plain text: an empty line starts a new paragraph."
        actions={
          items.some((item) => item.isPublished) ? (
            <Link
              href={localizePath("en", "/faq")}
              className={table.link}
              target="_blank"
            >
              Open in the shop
            </Link>
          ) : undefined
        }
      />
      <Panel title="Add a question">
        <FaqForm
          action={saveFaqAction.bind(null, null)}
          submit="Add question"
          resetOnDone
          initial={{
            topic: "orders",
            sort: (items.at(-1)?.sort ?? 0) + 10,
            published: true,
            texts: { en: empty, ar: empty, he: empty },
          }}
        />
      </Panel>
      {items.length === 0 ? (
        <Empty>No questions yet.</Empty>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((item) => {
            const languages = (["en", "ar", "he"] as const).filter(
              (code) => item.texts[code].question,
            );
            const first = languages[0] ?? "en";
            return (
              <li
                key={item.id}
                className="rounded-[var(--radius-control)] border border-line bg-ivory"
              >
                <details>
                  <summary className="flex cursor-pointer flex-wrap items-baseline gap-x-3 gap-y-1 px-5 py-4">
                    <span
                      dir="auto"
                      lang={first}
                      className="font-medium text-onyx"
                    >
                      {item.texts[first].question}
                    </span>
                    <span className="text-sm text-taupe">
                      {faqTopicNames[item.topic]}
                    </span>
                    <span className="text-sm text-taupe">
                      {languages.map((code) => languageNames[code]).join(", ")}
                    </span>
                    {item.isPublished ? (
                      <Pill tone="emerald">Published</Pill>
                    ) : (
                      <Pill>Hidden</Pill>
                    )}
                  </summary>
                  <div className="flex flex-col gap-5 border-t border-line px-5 py-5">
                    <FaqForm
                      action={saveFaqAction.bind(null, item.id)}
                      submit="Save question"
                      initial={{
                        topic: item.topic,
                        sort: item.sort,
                        published: item.isPublished,
                        texts: item.texts,
                      }}
                    />
                    <AdminForm
                      action={deleteFaqAction.bind(null, item.id)}
                      submit="Delete question"
                      variant="outline"
                      confirm="The question is removed in every language. This cannot be undone."
                    />
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
