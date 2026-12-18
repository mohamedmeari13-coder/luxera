"use client";

import { useState } from "react";
import { cn } from "@/lib/cn";
import { Icon } from "@/components/ui/Icon";

type Props = {
  saveLabel: string;
  removeLabel: string;
  initialSaved?: boolean;
  /** Persists the choice. Until the wishlist is built (phase C), the brand guide uses local state only. */
  onChange?: (saved: boolean) => void | Promise<void>;
  className?: string;
};

/** The heart on a product. Its label says exactly what pressing it will do. */
export function WishlistToggle({
  saveLabel,
  removeLabel,
  initialSaved = false,
  onChange,
  className,
}: Props) {
  const [saved, setSaved] = useState(initialSaved);
  return (
    <button
      type="button"
      aria-pressed={saved}
      aria-label={saved ? removeLabel : saveLabel}
      onClick={() => {
        const next = !saved;
        setSaved(next);
        void onChange?.(next);
      }}
      className={cn(
        "grid size-10 place-items-center rounded-full bg-pearl/85 text-onyx backdrop-blur-sm transition-colors hover:bg-pearl",
        className,
      )}
    >
      <Icon
        name="heart"
        size={20}
        filled={saved}
        className={cn(
          "transition-transform duration-300",
          saved && "scale-110 text-garnet",
        )}
      />
    </button>
  );
}
