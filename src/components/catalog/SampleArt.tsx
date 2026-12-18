import { useId } from "react";

export type SampleArtKind = "ring" | "pearl" | "pendant";

/**
 * Drawn stand-ins for product photography, used only in the brand guide and in development until
 * real photos exist. They follow the photo rules: one piece, warm sand ground, light from the top left,
 * a soft shadow, the piece filling about half the frame.
 */
export function SampleArt({
  kind,
  label,
}: {
  kind: SampleArtKind;
  label: string;
}) {
  const uid = useId().replace(/:/g, "");
  const gold = `gold-${uid}`;
  const ground = `ground-${uid}`;
  const pearl = `pearl-${uid}`;
  const blur = `blur-${uid}`;
  return (
    <svg
      viewBox="0 0 400 500"
      role="img"
      aria-label={label}
      className="block h-full w-full"
    >
      <defs>
        <radialGradient id={ground} cx="0.3" cy="0.2" r="1">
          <stop offset="0" stopColor="#f1e8d9" />
          <stop offset="1" stopColor="#ddcdb3" />
        </radialGradient>
        <linearGradient id={gold} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f3e6c6" />
          <stop offset="0.35" stopColor="#c9a86a" />
          <stop offset="0.6" stopColor="#8e6b35" />
          <stop offset="0.85" stopColor="#d9bf8a" />
          <stop offset="1" stopColor="#9a7640" />
        </linearGradient>
        <radialGradient id={pearl} cx="0.35" cy="0.3" r="0.75">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.45" stopColor="#f2ece2" />
          <stop offset="1" stopColor="#c9bca8" />
        </radialGradient>
        <filter id={blur} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="9" />
        </filter>
      </defs>
      <rect width="400" height="500" fill={`url(#${ground})`} />
      {kind === "ring" && (
        <g>
          <ellipse
            cx="205"
            cy="372"
            rx="112"
            ry="16"
            fill="#16130f"
            opacity="0.13"
            filter={`url(#${blur})`}
          />
          <ellipse
            cx="200"
            cy="285"
            rx="92"
            ry="78"
            fill="none"
            stroke={`url(#${gold})`}
            strokeWidth="15"
          />
          <ellipse
            cx="200"
            cy="285"
            rx="82"
            ry="68"
            fill="none"
            stroke="#7f5e2a"
            strokeOpacity="0.35"
            strokeWidth="1"
          />
          <path d="M184 212h32l-4-14h-24z" fill={`url(#${gold})`} />
          <path
            d="M200 150l26 30-26 28-26-28z"
            fill="#fbf8f2"
            stroke="#c9bca8"
            strokeWidth="1"
          />
          <path
            d="M200 150v58M174 180h52M187 165l13 15 13-15"
            fill="none"
            stroke="#d7cdbd"
            strokeWidth="0.8"
          />
        </g>
      )}
      {kind === "pearl" && (
        <g>
          <ellipse
            cx="208"
            cy="388"
            rx="70"
            ry="12"
            fill="#16130f"
            opacity="0.12"
            filter={`url(#${blur})`}
          />
          <circle cx="200" cy="148" r="13" fill={`url(#${gold})`} />
          {/* A straight line has no width for a gradient to span, so the link is a flat gold. */}
          <path d="M200 161v44" stroke="#b48e52" strokeWidth="3" />
          <path d="M188 205h24l-4 10h-16z" fill={`url(#${gold})`} />
          <circle cx="200" cy="278" r="64" fill={`url(#${pearl})`} />
          <ellipse
            cx="180"
            cy="252"
            rx="16"
            ry="10"
            fill="#ffffff"
            opacity="0.7"
            transform="rotate(-30 180 252)"
          />
        </g>
      )}
      {kind === "pendant" && (
        <g>
          <ellipse
            cx="206"
            cy="398"
            rx="60"
            ry="11"
            fill="#16130f"
            opacity="0.12"
            filter={`url(#${blur})`}
          />
          <path
            d="M70 40 Q 200 300 330 40"
            fill="none"
            stroke={`url(#${gold})`}
            strokeWidth="3"
            strokeDasharray="7 4"
            strokeLinecap="round"
          />
          <path
            d="M184 262h32l18 18v40l-18 18h-32l-18-18v-40z"
            fill={`url(#${gold})`}
          />
          <path
            d="M188 271h24l12 12v34l-12 12h-24l-12-12v-34z"
            fill="none"
            stroke="#fbf1d8"
            strokeOpacity="0.6"
            strokeWidth="1"
          />
          <path d="M200 289l9 11-9 11-9-11z" fill="#fbf8f2" />
        </g>
      )}
    </svg>
  );
}
