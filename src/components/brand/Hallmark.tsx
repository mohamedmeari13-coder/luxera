import { cn } from "@/lib/cn";

type Props = {
  /** The stamp itself: "925", "18K", "316L". */
  mark: string;
  /** What it means, for screen readers and the tooltip: "Sterling silver". */
  meaning: string;
  className?: string;
};

/** A purity stamp in the shape jewellers strike into metal. Always states a fact about the piece. */
export function Hallmark({ mark, meaning, className }: Props) {
  return (
    <span className={cn("hallmark", className)} title={meaning} translate="no">
      <span>
        <span aria-hidden="true">{mark}</span>
        <span className="sr-only">{meaning}</span>
      </span>
    </span>
  );
}
