"use client";

import Link from "next/link";
import { useActionState } from "react";
import { submitReview } from "@/app/actions/reviews";
import { FormMessage, useFocusOnError } from "@/components/account/FormParts";
import { Button } from "@/components/ui/Button";
import { TextAreaField, TextField } from "@/components/ui/Field";
import { Icon } from "@/components/ui/Icon";
import type { Locale } from "@/i18n/config";
import { idleForm } from "@/lib/forms";

type Labels = {
  rating: string;
  stars: readonly string[];
  title: string;
  body: string;
  bodyHint: string;
  name: string;
  nameHint: string;
  optional: string;
  submit: string;
  back: string;
};

/** Stars are real radio buttons: arrow keys move between them, and each says its number aloud. */
export function ReviewForm({
  locale,
  number,
  item,
  access,
  initial,
  backHref,
  labels,
}: {
  locale: Locale;
  number: string;
  item: string;
  access: string | null;
  initial: { rating: number; title: string; body: string; authorName: string };
  backHref: string;
  labels: Labels;
}) {
  const [state, action, pending] = useActionState(submitReview, idleForm);
  const form = useFocusOnError(state);
  if (state.status === "done")
    return (
      <div className="flex flex-col gap-6">
        <FormMessage state={state} />
        <Link
          href={backHref}
          className="self-start text-[0.9375rem] text-onyx underline decoration-line underline-offset-4 hover:decoration-gold-ink"
        >
          {labels.back}
        </Link>
      </div>
    );
  const chosen = Number(state.values?.rating ?? initial.rating) || 0;
  const ratingError = state.fields?.rating;
  return (
    <form ref={form} action={action} className="flex flex-col gap-6" noValidate>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="number" value={number} />
      <input type="hidden" name="item" value={item} />
      {access && <input type="hidden" name="k" value={access} />}
      {state.status === "error" && state.message && (
        <FormMessage state={state} />
      )}
      <fieldset
        className="flex flex-col gap-2"
        aria-describedby={ratingError ? "rating-error" : undefined}
      >
        <legend className="mb-1.5 text-sm font-medium text-onyx">
          {labels.rating}
        </legend>
        {/* Reversed in the markup and shown in order: filling every star before the chosen one. */}
        <div className="star-picker flex w-fit flex-row-reverse justify-end gap-1">
          {[5, 4, 3, 2, 1].map((n) => (
            <label key={n} className="cursor-pointer">
              <input
                type="radio"
                name="rating"
                value={n}
                defaultChecked={chosen === n}
                className="peer sr-only"
              />
              <span className="sr-only">{labels.stars[n - 1]}</span>
              <Icon
                name="star"
                size={30}
                filled
                className="star text-line transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-gold-ink"
              />
            </label>
          ))}
        </div>
        {ratingError && (
          <p
            id="rating-error"
            className="flex items-start gap-1.5 text-sm text-garnet"
          >
            <Icon name="alert" size={16} className="mt-0.5" />
            <span>{ratingError}</span>
          </p>
        )}
      </fieldset>
      <TextField
        label={labels.title}
        optionalLabel={labels.optional}
        name="title"
        maxLength={120}
        dir="auto"
        defaultValue={state.values?.title ?? initial.title}
        error={state.fields?.title}
      />
      <TextAreaField
        label={labels.body}
        hint={labels.bodyHint}
        name="body"
        maxLength={2000}
        required
        dir="auto"
        defaultValue={state.values?.body ?? initial.body}
        error={state.fields?.body}
      />
      <TextField
        label={labels.name}
        hint={labels.nameHint}
        name="authorName"
        maxLength={60}
        required
        autoComplete="nickname"
        dir="auto"
        defaultValue={state.values?.authorName ?? initial.authorName}
        error={state.fields?.authorName}
      />
      <Button
        type="submit"
        variant="solid"
        busy={pending}
        className="self-start"
      >
        {labels.submit}
      </Button>
    </form>
  );
}
