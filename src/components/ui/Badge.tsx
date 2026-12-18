import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export type BadgeTone = "onyx" | "pearl" | "garnet" | "outline";

const tones: Record<BadgeTone, string> = {
  onyx: "bg-onyx text-pearl",
  pearl: "bg-pearl/95 text-onyx",
  garnet: "bg-garnet text-pearl",
  outline: "border border-onyx/30 text-onyx",
};

/** A short state on a product: New, Sale, Sold out. Sentence case, never shouting. */
export function Badge({
  tone = "pearl",
  children,
  className,
}: {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center rounded-[var(--radius-control)] px-2.5 text-xs font-medium",
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}
