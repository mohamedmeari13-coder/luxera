"use client";

import { useState } from "react";

/**
 * Sharing a piece. Plain links: nothing from a social network loads on the page, and nothing is
 * sent anywhere unless the visitor presses one. "Copy link" uses the phone's own share sheet
 * when there is one.
 */
export function ShareLinks({
  url,
  title,
  image,
  labels,
}: {
  url: string;
  title: string;
  image: string | null;
  labels: {
    share: string;
    whatsapp: string;
    facebook: string;
    pinterest: string;
    email: string;
    copy: string;
    copied: string;
  };
}) {
  const [copied, setCopied] = useState(false);
  const u = encodeURIComponent(url);
  const t = encodeURIComponent(title);
  const links = [
    [labels.whatsapp, `https://wa.me/?text=${t}%20${u}`],
    [labels.facebook, `https://www.facebook.com/sharer/sharer.php?u=${u}`],
    ...(image
      ? [
          [
            labels.pinterest,
            `https://www.pinterest.com/pin/create/button/?url=${u}&media=${encodeURIComponent(image)}&description=${t}`,
          ],
        ]
      : []),
    [labels.email, `mailto:?subject=${t}&body=${u}`],
  ] as const;
  const linkClass =
    "text-onyx underline decoration-line underline-offset-4 hover:decoration-gold-ink";
  return (
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-2 text-sm">
      <span className="text-taupe">{labels.share}</span>
      {links.map(([label, href]) => (
        <a
          key={label}
          href={href}
          target={href.startsWith("mailto:") ? undefined : "_blank"}
          rel="noopener noreferrer"
          className={linkClass}
        >
          {label}
        </a>
      ))}
      <button
        type="button"
        className={linkClass}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url);
            setCopied(true);
            setTimeout(() => setCopied(false), 2500);
          } catch {
            /* No clipboard here: the address bar still has the link. */
          }
        }}
      >
        {labels.copy}
      </button>
      <span aria-live="polite" className="text-emerald">
        {copied ? labels.copied : ""}
      </span>
    </div>
  );
}
