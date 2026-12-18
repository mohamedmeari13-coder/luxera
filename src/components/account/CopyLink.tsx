"use client";

import { useState } from "react";

/** A link to share, shown in full, with a button that copies it. */
export function CopyLink({
  url,
  label,
  copyLabel,
  copiedLabel,
}: {
  url: string;
  label: string;
  copyLabel: string;
  copiedLabel: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <label className="text-sm text-taupe" htmlFor="invite-link">
        {label}
      </label>
      <div className="flex flex-wrap items-stretch gap-2">
        <input
          id="invite-link"
          readOnly
          value={url}
          dir="ltr"
          onFocus={(event) => event.currentTarget.select()}
          className="h-11 min-w-0 flex-1 border border-line bg-ivory px-3 text-[0.9375rem] text-onyx"
        />
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
              setCopied(true);
              setTimeout(() => setCopied(false), 2500);
            } catch {
              document.getElementById("invite-link")?.focus();
            }
          }}
          className="h-11 border border-onyx px-5 text-[0.9375rem] text-onyx hover:bg-onyx hover:text-pearl"
        >
          {copyLabel}
        </button>
      </div>
      <p aria-live="polite" className="min-h-5 text-sm text-emerald">
        {copied ? copiedLabel : ""}
      </p>
    </div>
  );
}
