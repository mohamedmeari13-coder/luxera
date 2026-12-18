"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import {
  AdminForm,
  Check,
  Input,
  Select,
  TextArea,
  type AdminAction,
} from "@/components/admin/forms";
import { faqTopicNames } from "@/components/admin/content-names";
import { Panel } from "@/components/admin/ui";
import { buttonClasses } from "@/components/ui/Button";
import { cn } from "@/lib/cn";

/*
 * Panel forms for the shop's content: articles, questions and answers, collections and homepage
 * banners. Each language has its own column; Arabic and Hebrew fields are typed right to left.
 */

export type Photo = { id: string; width: number; height: number };

const languages = [
  { code: "en", name: "English", dir: "ltr" },
  { code: "ar", name: "Arabic", dir: "rtl" },
  { code: "he", name: "Hebrew", dir: "rtl" },
] as const;
type Code = (typeof languages)[number]["code"];

/** One photo, uploaded on choosing it; the form keeps only its id. */
export function PhotoField({
  name,
  purpose,
  initial,
  label,
  hint,
  error,
}: {
  name: string;
  purpose: "banner" | "article";
  initial: Photo | null;
  label: string;
  hint?: string;
  error?: string;
}) {
  const [photo, setPhoto] = useState<Photo | null>(initial);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const field = useRef<HTMLInputElement>(null);
  // When the form is emptied after adding (a new banner), the photo goes too.
  useEffect(() => {
    const form = field.current?.form;
    if (!form) return;
    const clear = () => {
      setPhoto(initial);
      setNote(null);
    };
    form.addEventListener("reset", clear);
    return () => form.removeEventListener("reset", clear);
  }, [initial]);

  async function upload(file: File) {
    setBusy(true);
    setNote(null);
    const body = new FormData();
    body.set("file", file);
    try {
      const response = await fetch(`/api/admin/media?for=${purpose}`, {
        method: "POST",
        body,
      });
      const answer = (await response.json()) as {
        message?: string;
        photo?: Photo;
      };
      if (response.ok && answer.photo) {
        setPhoto(answer.photo);
        setNote({
          ok: true,
          text: "Uploaded. Save to keep it.",
        });
      } else
        setNote({
          ok: false,
          text: answer.message ?? `${file.name}: something went wrong.`,
        });
    } catch {
      setNote({
        ok: false,
        text: `${file.name}: the upload did not finish. Check the connection and try again.`,
      });
    }
    setBusy(false);
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium">{label}</p>
      <input ref={field} type="hidden" name={name} value={photo?.id ?? ""} />
      {photo ? (
        <Image
          src={`/media/${photo.id}`}
          alt=""
          width={photo.width}
          height={photo.height}
          sizes="20rem"
          className="h-auto max-h-56 w-auto max-w-80 border border-line bg-sand object-contain"
        />
      ) : (
        <p className="text-sm text-taupe">No photo yet.</p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <label
          className={cn(
            buttonClasses("outline", "sm"),
            "w-fit cursor-pointer focus-within:outline-2 focus-within:outline-offset-3 focus-within:outline-gold-ink",
            busy && "pointer-events-none opacity-60",
          )}
        >
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,image/avif,image/heic"
            className="sr-only"
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void upload(file);
            }}
          />
          {busy
            ? "Uploading…"
            : photo
              ? "Choose another photo"
              : "Choose a photo"}
        </label>
        {photo && (
          <button
            type="button"
            className="text-sm text-taupe underline underline-offset-4 hover:text-onyx"
            onClick={() => setPhoto(null)}
          >
            Remove the photo
          </button>
        )}
      </div>
      {note && (
        <p
          className={cn("text-sm", note.ok ? "text-emerald" : "text-garnet")}
          role="status"
        >
          {note.text}
        </p>
      )}
      {error && <p className="text-sm text-garnet">{error}</p>}
      {hint && !error && <p className="text-sm text-taupe">{hint}</p>}
    </div>
  );
}

const textHelp =
  'Plain text: an empty line between paragraphs, "## " at the start of a line for a heading, "- " for a list item.';

// ---------------------------------------------------------------- articles

export type ArticleInitial = {
  kind: "journal" | "guide";
  slug: string;
  cover: Photo | null;
  published: boolean;
  texts: Record<
    Code,
    {
      title: string;
      excerpt: string;
      body: string;
      seoTitle: string;
      seoDescription: string;
    }
  >;
};

export function ArticleForm({
  action,
  initial,
  submit,
}: {
  action: AdminAction;
  initial: ArticleInitial;
  submit: string;
}) {
  return (
    <AdminForm action={action} submit={submit} className="flex flex-col gap-6">
      {(state) => {
        const error = (name: string) => state.fields?.[name];
        return (
          <>
            <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
              <Select
                label="Section"
                name="kind"
                defaultValue={initial.kind}
                options={[
                  { value: "journal", label: "Journal (stories and news)" },
                  {
                    value: "guide",
                    label: "Guides (sizes, materials, care, styling)",
                  },
                ]}
              />
              <Input
                label="Address"
                name="slug"
                defaultValue={initial.slug}
                maxLength={80}
                dir="ltr"
                placeholder="made from the English title if left empty"
                hint="The end of the article's link, the same in every language."
                error={error("slug")}
              />
            </div>
            <PhotoField
              name="coverMediaId"
              purpose="article"
              label="Cover photo"
              hint="Shown at the top of the article, in the list and when the link is shared. Wide photos work best."
              initial={initial.cover}
            />
            <p className="max-w-[70ch] text-sm text-taupe">
              {textHelp} An article shows in each language it is written in;
              leave a language empty to leave it out there.
            </p>
            <div className="grid gap-6 2xl:grid-cols-3">
              {languages.map(({ code, name, dir }) => {
                const text = initial.texts[code];
                return (
                  <Panel key={code} title={name}>
                    <div className="flex flex-col gap-4">
                      <Input
                        label="Title"
                        name={`title_${code}`}
                        defaultValue={text.title}
                        maxLength={160}
                        dir={dir}
                        lang={code}
                        error={error(`title_${code}`)}
                      />
                      <TextArea
                        label="Summary"
                        name={`excerpt_${code}`}
                        defaultValue={text.excerpt}
                        maxLength={300}
                        rows={3}
                        dir={dir}
                        lang={code}
                        hint="One or two sentences for the list of articles."
                        error={error(`excerpt_${code}`)}
                      />
                      <TextArea
                        label="Text"
                        name={`body_${code}`}
                        defaultValue={text.body}
                        maxLength={60000}
                        rows={18}
                        dir={dir}
                        lang={code}
                        error={error(`body_${code}`)}
                      />
                      <Input
                        label="Title in search results"
                        name={`seoTitle_${code}`}
                        defaultValue={text.seoTitle}
                        maxLength={70}
                        dir={dir}
                        lang={code}
                        hint="Optional. The title is used when empty."
                        error={error(`seoTitle_${code}`)}
                      />
                      <TextArea
                        label="Description in search results"
                        name={`seoDescription_${code}`}
                        defaultValue={text.seoDescription}
                        maxLength={300}
                        rows={2}
                        dir={dir}
                        lang={code}
                        hint="Optional. The summary is used when empty."
                        error={error(`seoDescription_${code}`)}
                      />
                    </div>
                  </Panel>
                );
              })}
            </div>
            <Check
              name="publish"
              label="Published in the shop"
              defaultChecked={initial.published}
            />
          </>
        );
      }}
    </AdminForm>
  );
}

// ---------------------------------------------------------------- questions and answers

export type FaqInitial = {
  topic: keyof typeof faqTopicNames;
  sort: number;
  published: boolean;
  texts: Record<Code, { question: string; answer: string }>;
};

export function FaqForm({
  action,
  initial,
  submit,
  resetOnDone = false,
}: {
  action: AdminAction;
  initial: FaqInitial;
  submit: string;
  resetOnDone?: boolean;
}) {
  return (
    <AdminForm
      action={action}
      submit={submit}
      resetOnDone={resetOnDone}
      className="flex flex-col gap-5"
    >
      {(state) => {
        const error = (name: string) => state.fields?.[name];
        return (
          <>
            <div className="grid max-w-xl gap-4 sm:grid-cols-[minmax(0,1fr)_8rem]">
              <Select
                label="Topic"
                name="topic"
                defaultValue={initial.topic}
                options={Object.entries(faqTopicNames).map(
                  ([value, label]) => ({ value, label }),
                )}
              />
              <Input
                label="Position"
                name="sort"
                inputMode="numeric"
                defaultValue={String(initial.sort)}
                hint="Lower comes first."
              />
            </div>
            <div className="grid gap-5 xl:grid-cols-3">
              {languages.map(({ code, name, dir }) => (
                <div key={code} className="flex flex-col gap-3">
                  <Input
                    label={`Question (${name})`}
                    name={`question_${code}`}
                    defaultValue={initial.texts[code].question}
                    maxLength={300}
                    dir={dir}
                    lang={code}
                    error={error(`question_${code}`)}
                  />
                  <TextArea
                    label={`Answer (${name})`}
                    name={`answer_${code}`}
                    defaultValue={initial.texts[code].answer}
                    maxLength={4000}
                    rows={5}
                    dir={dir}
                    lang={code}
                    error={error(`answer_${code}`)}
                  />
                </div>
              ))}
            </div>
            <Check
              name="publish"
              label="Published on the questions page"
              defaultChecked={initial.published}
            />
          </>
        );
      }}
    </AdminForm>
  );
}

// ---------------------------------------------------------------- collections

export type PieceOption = {
  id: string;
  sku: string;
  title: string;
  status: string;
};

export type CollectionInitial = {
  code: string;
  isActive: boolean;
  isFeatured: boolean;
  startsAt: string;
  endsAt: string;
  sort: number;
  productIds: string[];
  texts: Record<
    Code,
    {
      title: string;
      slug: string;
      description: string;
      seoTitle: string;
      seoDescription: string;
    }
  >;
};

function PiecePicker({
  pieces,
  chosen,
  error,
}: {
  pieces: PieceOption[];
  chosen: string[];
  error?: string;
}) {
  const [filter, setFilter] = useState("");
  const needle = filter.trim().toLowerCase();
  const shown = (piece: PieceOption) =>
    !needle || `${piece.title} ${piece.sku}`.toLowerCase().includes(needle);
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-sm font-medium">Pieces</legend>
      <Input
        label="Find a piece"
        type="search"
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
        placeholder="Name or SKU"
      />
      <div className="max-h-80 overflow-y-auto border border-stroke p-3">
        {pieces.map((piece) => (
          <Check
            key={piece.id}
            name="productIds"
            value={piece.id}
            label={
              <>
                {piece.title}{" "}
                <span className="text-taupe" dir="ltr">
                  {piece.sku}
                </span>
                {piece.status !== "active" && (
                  <span className="text-taupe"> (not on sale yet)</span>
                )}
              </>
            }
            defaultChecked={chosen.includes(piece.id)}
            className={shown(piece) ? "py-1" : "hidden"}
          />
        ))}
        {!pieces.some(shown) && (
          <p className="text-sm text-taupe">No piece matches.</p>
        )}
      </div>
      <p className="text-sm text-taupe">
        Newly ticked pieces join the end of the collection. Change the order
        below, after saving.
      </p>
      {error && (
        <p className="text-sm text-garnet" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}

export function CollectionForm({
  action,
  initial,
  pieces,
  submit,
}: {
  action: AdminAction;
  initial: CollectionInitial;
  pieces: PieceOption[];
  submit: string;
}) {
  return (
    <AdminForm action={action} submit={submit} className="flex flex-col gap-6">
      {(state) => {
        const error = (name: string) => state.fields?.[name];
        return (
          <>
            <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
              <Input
                label="Code"
                name="code"
                defaultValue={initial.code}
                maxLength={40}
                dir="ltr"
                hint="For the team only, for example: gifts-for-her."
                error={error("code")}
              />
              <Input
                label="Position"
                name="sort"
                inputMode="numeric"
                defaultValue={String(initial.sort)}
                hint="Lower comes first among collections."
              />
              <Input
                label="Shown from (Israel time)"
                name="startsAt"
                type="datetime-local"
                defaultValue={initial.startsAt}
                hint="Optional."
                error={error("startsAt")}
              />
              <Input
                label="Shown until (Israel time)"
                name="endsAt"
                type="datetime-local"
                defaultValue={initial.endsAt}
                hint="Optional."
                error={error("endsAt")}
              />
            </div>
            <div className="flex flex-col gap-3">
              <Check
                name="isActive"
                label="Switched on (shown in the shop)"
                defaultChecked={initial.isActive}
              />
              <Check
                name="isFeatured"
                label="Featured on the homepage"
                defaultChecked={initial.isFeatured}
              />
            </div>
            <div className="grid gap-6 2xl:grid-cols-3">
              {languages.map(({ code, name, dir }) => {
                const text = initial.texts[code];
                return (
                  <Panel key={code} title={name}>
                    <div className="flex flex-col gap-4">
                      <Input
                        label="Name"
                        name={`title_${code}`}
                        defaultValue={text.title}
                        maxLength={120}
                        dir={dir}
                        lang={code}
                        error={error(`title_${code}`)}
                      />
                      <Input
                        label="Address"
                        name={`slug_${code}`}
                        defaultValue={text.slug}
                        maxLength={80}
                        dir="ltr"
                        hint="Small Latin letters and dashes. Made from the name if empty."
                        error={error(`slug_${code}`)}
                      />
                      <TextArea
                        label="Description"
                        name={`description_${code}`}
                        defaultValue={text.description}
                        maxLength={2000}
                        rows={4}
                        dir={dir}
                        lang={code}
                        error={error(`description_${code}`)}
                      />
                      <Input
                        label="Title in search results"
                        name={`seoTitle_${code}`}
                        defaultValue={text.seoTitle}
                        maxLength={70}
                        dir={dir}
                        lang={code}
                        hint="Optional."
                        error={error(`seoTitle_${code}`)}
                      />
                      <TextArea
                        label="Description in search results"
                        name={`seoDescription_${code}`}
                        defaultValue={text.seoDescription}
                        maxLength={300}
                        rows={2}
                        dir={dir}
                        lang={code}
                        hint="Optional."
                        error={error(`seoDescription_${code}`)}
                      />
                    </div>
                  </Panel>
                );
              })}
            </div>
            <PiecePicker
              pieces={pieces}
              chosen={initial.productIds}
              error={error("productIds")}
            />
          </>
        );
      }}
    </AdminForm>
  );
}

// ---------------------------------------------------------------- banners

export type BannerInitial = {
  photo: Photo | null;
  linkPath: string;
  isActive: boolean;
  startsAt: string;
  endsAt: string;
  sort: number;
  texts: Record<
    Code,
    { headline: string; text: string; buttonLabel: string; altText: string }
  >;
};

export function BannerForm({
  action,
  initial,
  submit,
  resetOnDone = false,
}: {
  action: AdminAction;
  initial: BannerInitial;
  submit: string;
  resetOnDone?: boolean;
}) {
  return (
    <AdminForm
      action={action}
      submit={submit}
      resetOnDone={resetOnDone}
      className="flex flex-col gap-6"
    >
      {(state) => {
        const error = (name: string) => state.fields?.[name];
        return (
          <>
            <PhotoField
              name="mediaId"
              purpose="banner"
              label="Photo"
              hint="A wide photo, at least 1600 pixels across, with calm space for the headline."
              initial={initial.photo}
              error={error("mediaId")}
            />
            <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
              <Input
                label="Leads to"
                name="linkPath"
                defaultValue={initial.linkPath}
                maxLength={200}
                dir="ltr"
                placeholder="/shop/rings"
                hint="A page of this shop. Its address in any language works."
                error={error("linkPath")}
              />
              <Input
                label="Position"
                name="sort"
                inputMode="numeric"
                defaultValue={String(initial.sort)}
                hint="Lower comes first. Up to three banners show."
              />
              <Input
                label="Shown from (Israel time)"
                name="startsAt"
                type="datetime-local"
                defaultValue={initial.startsAt}
                hint="Optional."
                error={error("startsAt")}
              />
              <Input
                label="Shown until (Israel time)"
                name="endsAt"
                type="datetime-local"
                defaultValue={initial.endsAt}
                hint="Optional."
                error={error("endsAt")}
              />
            </div>
            <div className="grid gap-6 xl:grid-cols-3">
              {languages.map(({ code, name, dir }) => {
                const text = initial.texts[code];
                return (
                  <Panel key={code} title={name}>
                    <div className="flex flex-col gap-4">
                      <Input
                        label="Headline"
                        name={`headline_${code}`}
                        defaultValue={text.headline}
                        maxLength={90}
                        dir={dir}
                        lang={code}
                        error={error(`headline_${code}`)}
                      />
                      <TextArea
                        label="Line under it"
                        name={`text_${code}`}
                        defaultValue={text.text}
                        maxLength={220}
                        rows={2}
                        dir={dir}
                        lang={code}
                        hint="Optional."
                        error={error(`text_${code}`)}
                      />
                      <Input
                        label="Button"
                        name={`buttonLabel_${code}`}
                        defaultValue={text.buttonLabel}
                        maxLength={30}
                        dir={dir}
                        lang={code}
                        hint="Optional, for example: See the rings."
                        error={error(`buttonLabel_${code}`)}
                      />
                      <Input
                        label="What the photo shows"
                        name={`altText_${code}`}
                        defaultValue={text.altText}
                        maxLength={200}
                        dir={dir}
                        lang={code}
                        hint="Read aloud to visitors who cannot see it."
                        error={error(`altText_${code}`)}
                      />
                    </div>
                  </Panel>
                );
              })}
            </div>
            <Check
              name="isActive"
              label="On the homepage"
              hint="Needs the headline and photo description in all three languages."
              defaultChecked={initial.isActive}
            />
          </>
        );
      }}
    </AdminForm>
  );
}
