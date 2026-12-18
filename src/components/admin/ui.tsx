import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/*
 * The admin panel's building blocks. Quiet and dense: hairlines instead of cards, figures in
 * tabular numbers, the display face only for page titles. Status colours are the stones of the
 * store's palette (docs/design-system.md).
 */

export function PageHeader({
  title,
  description,
  actions,
  back,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  back?: { href: string; label: string };
}) {
  return (
    <header className="flex flex-col gap-3 border-b border-line pb-6">
      {back && (
        <Link
          href={back.href}
          className="w-fit text-sm text-taupe underline decoration-line underline-offset-4 hover:text-onyx"
        >
          {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <h1 className="text-3xl">{title}</h1>
          {description && (
            <p className="max-w-[70ch] text-[0.9375rem] text-taupe">
              {description}
            </p>
          )}
        </div>
        {actions && (
          <div className="flex flex-wrap items-center gap-3">{actions}</div>
        )}
      </div>
    </header>
  );
}

export function Panel({
  title,
  description,
  actions,
  children,
  className,
  id,
}: {
  title?: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section
      id={id}
      aria-labelledby={title && id ? `${id}-title` : undefined}
      className={cn(
        "flex min-w-0 flex-col gap-4 border border-line bg-ivory p-5",
        className,
      )}
    >
      {(title || actions) && (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            {title && (
              <h2
                id={id ? `${id}-title` : undefined}
                className="font-sans text-base font-medium"
              >
                {title}
              </h2>
            )}
            {description && (
              <p className="max-w-[70ch] text-sm text-taupe">{description}</p>
            )}
          </div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export type PillTone =
  "neutral" | "emerald" | "topaz" | "garnet" | "sapphire" | "onyx";

const pillTones: Record<PillTone, string> = {
  neutral: "bg-sand/70 text-onyx",
  emerald: "bg-emerald-wash text-emerald",
  topaz: "bg-topaz-wash text-topaz",
  garnet: "bg-garnet-wash text-garnet",
  sapphire: "bg-sapphire-wash text-sapphire",
  onyx: "bg-onyx text-pearl",
};

export const productStatusTone: Record<string, PillTone> = {
  active: "emerald",
  draft: "neutral",
  archived: "topaz",
};

export function Pill({
  tone = "neutral",
  children,
  className,
}: {
  tone?: PillTone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center whitespace-nowrap rounded-full px-2.5 text-xs font-medium",
        pillTones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <p className="border border-dashed border-line px-5 py-8 text-center text-[0.9375rem] text-taupe">
      {children}
    </p>
  );
}

/** Label and value pairs, two columns on wide screens. */
export function Facts({
  items,
  className,
}: {
  items: Array<[string, ReactNode]>;
  className?: string;
}) {
  return (
    <dl
      className={cn(
        "grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-6 gap-y-2 text-[0.9375rem]",
        className,
      )}
    >
      {items.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-taupe">{label}</dt>
          <dd className="min-w-0 break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Classes for admin tables: a hairline under each row, figures right-aligned. */
export const table = {
  wrap: "overflow-x-auto border border-line bg-ivory",
  table: "w-full border-collapse text-[0.9375rem]",
  head: "border-b border-line bg-pearl text-left text-sm text-taupe",
  th: "px-4 py-2.5 font-medium whitespace-nowrap",
  row: "border-b border-line last:border-b-0 align-top",
  td: "px-4 py-3",
  num: "px-4 py-3 text-right tabular-nums whitespace-nowrap",
  link: "font-medium underline decoration-line underline-offset-4 hover:decoration-onyx",
};

export function Pagination({
  page,
  pages,
  href,
}: {
  page: number;
  pages: number;
  href: (page: number) => string;
}) {
  if (pages <= 1) return null;
  return (
    <nav
      aria-label="Pages"
      className="flex items-center justify-between gap-4 text-sm"
    >
      {page > 1 ? (
        <Link href={href(page - 1)} className={table.link}>
          Previous page
        </Link>
      ) : (
        <span />
      )}
      <span className="text-taupe">
        Page {page} of {pages}
      </span>
      {page < pages ? (
        <Link href={href(page + 1)} className={table.link}>
          Next page
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}

/** For a page this person's roles do not cover. The server refuses the actions too. */
export function NoAccess({ what }: { what: string }) {
  return (
    <div className="flex flex-col gap-3 py-10">
      <h1 className="text-3xl">Not part of your role</h1>
      <p className="max-w-[60ch] text-taupe">
        Your role does not include {what}. If you need it, ask the person who
        manages staff to add it to your role.
      </p>
    </div>
  );
}

export const dateTime = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Jerusalem",
});

export const dateOnly = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeZone: "Asia/Jerusalem",
});

export const orderStatusTone: Record<string, PillTone> = {
  pending_payment: "neutral",
  paid: "topaz",
  processing: "topaz",
  ready_to_ship: "topaz",
  shipped: "sapphire",
  delivered: "emerald",
  completed: "emerald",
  cancelled: "neutral",
  payment_failed: "neutral",
  expired: "neutral",
};

export const paymentStatusTone: Record<string, PillTone> = {
  unpaid: "neutral",
  pending: "neutral",
  authorized: "sapphire",
  paid: "emerald",
  partially_refunded: "garnet",
  refunded: "garnet",
  failed: "neutral",
};

/** A country's English name from its two-letter code. */
export function countryName(code: string | null | undefined): string {
  if (!code) return "—";
  try {
    return new Intl.DisplayNames("en", { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}
