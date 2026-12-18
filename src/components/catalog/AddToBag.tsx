"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef } from "react";
import { addToBag } from "@/app/actions/bag";
import { track } from "@/components/analytics/track";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import type { Locale } from "@/i18n/config";
import { idleForm } from "@/lib/forms";

export type AddToBagProps = {
  locale: Locale;
  bagHref: string;
  labels: { add: string; viewBag: string };
  /** For the "added to bag" shop event: the piece's name and each option's code and price. */
  tracking?: {
    name: string;
    variants: Record<
      string,
      { sku: string; price: number; currency: string } | null
    >;
  };
};

/** Adds the chosen variant to the bag. The server decides whether it can be sold and how many are left. */
export function AddToBag({
  locale,
  bagHref,
  labels,
  variantId,
  tracking,
}: AddToBagProps & { variantId: string }) {
  const [state, action, pending] = useActionState(addToBag, idleForm);
  const reported = useRef(state);
  useEffect(() => {
    const option = tracking?.variants[variantId];
    if (reported.current === state) return;
    reported.current = state;
    if (state.status !== "done" || !tracking || !option) return;
    track("add_to_cart", {
      currency: option.currency,
      value: option.price,
      items: [
        {
          item_id: option.sku,
          item_name: tracking.name,
          price: option.price,
          quantity: 1,
        },
      ],
    });
    // Once per successful add: each answer from the server is a new state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="variantId" value={variantId} />
      <Button
        type="submit"
        variant="solid"
        size="lg"
        icon="bag"
        busy={pending}
        className="w-full sm:max-w-sm"
      >
        {labels.add}
      </Button>
      {state.message && (
        <Notice
          tone={state.status === "error" ? "garnet" : "emerald"}
          className="sm:max-w-sm"
        >
          <span className="flex flex-wrap items-baseline gap-x-3">
            <span>{state.message}</span>
            <Link
              href={bagHref}
              className="text-onyx underline decoration-gold-ink underline-offset-4"
            >
              {labels.viewBag}
            </Link>
          </span>
        </Notice>
      )}
    </form>
  );
}
