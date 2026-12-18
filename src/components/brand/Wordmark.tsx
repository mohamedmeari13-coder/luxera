import type { CSSProperties } from "react";
import { cn } from "@/lib/cn";

type Props = {
  /** The brand name. Configurable; an É in it gets the cut-gem accent. */
  name?: string;
  /**
   * What screen readers say instead of the name, e.g. "LUXÉRA home page" in a link. Spoken from
   * the link's own content, so its visible letters and its name stay in step (no aria-label).
   */
  label?: string;
  /** Letter spacing in em. The facet is centred over the É with it. */
  tracking?: number;
  tone?: "onyx" | "pearl" | "foil";
  /** Light crosses the foil once (home page only). */
  sweep?: boolean;
  className?: string;
};

/**
 * The LUXÉRA wordmark: Bellefair capitals, widely spaced, with the acute accent drawn as a small
 * faceted stone. Always Latin and left-to-right, whatever the page language.
 */
export function Wordmark({
  name = "LUXÉRA",
  label,
  tracking = 0.2,
  tone = "onyx",
  sweep = false,
  className,
}: Props) {
  const index = name.indexOf("É");
  const style = {
    "--wordmark-tracking": `${tracking}em`,
    letterSpacing: `${tracking}em`,
  } as CSSProperties;
  return (
    <span
      className={cn("inline-block whitespace-nowrap", className)}
      translate="no"
    >
      <span className="sr-only">{label ?? name}</span>
      <span
        aria-hidden="true"
        dir="ltr"
        style={style}
        className={cn(
          "wordmark inline-block leading-none [font-family:var(--font-bellefair),serif]",
          // The trailing letter space would push the word off centre.
          "-me-[var(--wordmark-tracking)]",
          tone === "onyx" && "text-onyx",
          tone === "pearl" && "text-pearl",
          tone === "foil" && "foil",
          tone === "foil" && sweep && "foil-sweep",
        )}
      >
        {index === -1 ? (
          name
        ) : (
          <>
            {name.slice(0, index)}
            <span className="facet-e">E</span>
            {name.slice(index + 1)}
          </>
        )}
      </span>
    </span>
  );
}
