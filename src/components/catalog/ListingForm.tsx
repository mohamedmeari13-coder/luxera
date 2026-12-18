"use client";

import Form from "next/form";
import { useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/ui/Icon";
import { cn } from "@/lib/cn";

type Props = {
  action: string;
  filters: ReactNode | null;
  toolbar: ReactNode;
  results: ReactNode;
  showLabel: string;
  hideLabel: string;
  applyLabel: string;
};

/**
 * Filters and sorting as one GET form: the address holds the choice, so it can be shared, bookmarked
 * and indexed sensibly. Any change applies at once; without JavaScript the Apply button does.
 * On small screens the filters fold behind a button.
 */
export function ListingForm({
  action,
  filters,
  toolbar,
  results,
  showLabel,
  hideLabel,
  applyLabel,
}: Props) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const form = useRef<HTMLFormElement>(null);
  const searchParams = useSearchParams();

  // The boxes and the sort follow the address: after "Clear filters" or the Back button they show
  // what the results show. Set in place, so keyboard focus stays where it was.
  useEffect(() => {
    if (!form.current) return;
    for (const element of Array.from(form.current.elements)) {
      if (element instanceof HTMLInputElement && element.type === "checkbox") {
        element.checked = searchParams
          .getAll(element.name)
          .includes(element.value);
      } else if (element instanceof HTMLSelectElement) {
        element.value =
          searchParams.get(element.name) ?? element.options[0]?.value ?? "";
      }
    }
  }, [searchParams]);

  return (
    <Form
      ref={form}
      action={action}
      scroll={false}
      onChange={(event) => event.currentTarget.requestSubmit()}
      className="mt-10 lg:grid lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-14"
    >
      {filters && (
        <div className="lg:hidden">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen((value) => !value)}
            className="flex h-11 w-full items-center justify-between border-y border-line text-[0.9375rem] text-onyx"
          >
            {open ? hideLabel : showLabel}
            <Icon name={open ? "minus" : "plus"} size={18} />
          </button>
        </div>
      )}
      {filters ? (
        <aside
          id={panelId}
          className={cn("pt-6 lg:block lg:pt-0", open ? "block" : "hidden")}
        >
          {filters}
          <noscript>
            <button
              type="submit"
              className="mt-6 h-11 w-full bg-onyx text-sm text-pearl"
            >
              {applyLabel}
            </button>
          </noscript>
        </aside>
      ) : (
        <div className="hidden lg:block" />
      )}
      <div className="min-w-0">
        {toolbar}
        {results}
      </div>
    </Form>
  );
}
