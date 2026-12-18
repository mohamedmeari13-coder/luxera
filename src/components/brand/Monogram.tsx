import { useId } from "react";

type Props = {
  size?: number;
  tone?: "gold" | "onyx" | "pearl";
  className?: string;
  title?: string;
};

/**
 * The monogram: a Didone L and its faceted accent inside a hallmark cartouche. For small spaces
 * (favicon, footer, packaging seal) where the wordmark would be too small to read.
 */
export function Monogram({
  size = 40,
  tone = "gold",
  className,
  title,
}: Props) {
  const gradientId = useId();
  const paint =
    tone === "gold"
      ? `url(#${gradientId})`
      : tone === "onyx"
        ? "var(--color-onyx)"
        : "var(--color-pearl)";
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      className={className}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#c9a86a" />
          <stop offset="0.45" stopColor="#8e6b35" />
          <stop offset="1" stopColor="#7f5e2a" />
        </linearGradient>
      </defs>
      <path
        d="M12.5 2.75h23l9.75 9.75v23l-9.75 9.75h-23L2.75 35.5v-23z"
        fill="none"
        stroke={paint}
        strokeWidth="1.5"
      />
      <g fill={paint}>
        <rect x="17" y="13" width="5" height="22" />
        <rect x="14.5" y="13" width="10" height="1.1" />
        <rect x="14.5" y="33.9" width="18.5" height="1.1" />
        <rect x="31.9" y="28.5" width="1.1" height="6.5" />
        <path d="M30 13.6l2.6 2.9-2.6 2.9-2.6-2.9z" />
      </g>
    </svg>
  );
}
