import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/*
 * The icon set: 24px grid, 1.25px hairline strokes with round ends, matching the light weight of the
 * type. Direction-bound icons (chevrons, return) mirror in Arabic and Hebrew.
 */
const paths = {
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6.25" />
      <path d="M15.2 15.2 20 20" />
    </>
  ),
  bag: (
    <>
      <path d="M5 8.5h14l-1.1 11.5H6.1z" />
      <path d="M9 8.5V7a3 3 0 0 1 6 0v1.5" />
    </>
  ),
  heart: (
    <path d="M12 19.6s-7.3-4.4-7.3-9.7A4.1 4.1 0 0 1 12 7.5a4.1 4.1 0 0 1 7.3 2.4c0 5.3-7.3 9.7-7.3 9.7z" />
  ),
  user: (
    <>
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <ellipse cx="12" cy="12" rx="3.6" ry="8.5" />
      <path d="M3.5 12h17M5.2 7.5h13.6M5.2 16.5h13.6" />
    </>
  ),
  chevronDown: <path d="m7 10 5 5 5-5" />,
  chevronEnd: <path d="m10 7 5 5-5 5" />,
  close: <path d="M6.5 6.5 17.5 17.5M17.5 6.5 6.5 17.5" />,
  menu: <path d="M4 8.5h16M4 15.5h16" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  truck: (
    <>
      <path d="M3 6.5h11v10H3zM14 10h4l3 3.2v3.3h-7" />
      <circle cx="7" cy="17.5" r="1.6" />
      <circle cx="17.2" cy="17.5" r="1.6" />
    </>
  ),
  return: <path d="M9 7 5 11l4 4M5 11h9.5a4.5 4.5 0 0 1 0 9H11" />,
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="9.5" rx="1" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
    </>
  ),
  gift: (
    <>
      <path d="M4 9h16v4H4zM5.5 13h13v7h-13zM12 9v11" />
      <path d="M12 9c-1.6-3.1-5-3.4-5-1.3C7 9 9.6 9 12 9zm0 0c1.6-3.1 5-3.4 5-1.3C17 9 14.4 9 12 9z" />
    </>
  ),
  star: (
    <path d="m12 3.8 2.5 5.3 5.7.6-4.3 3.9 1.3 5.6L12 16.3l-5.2 2.9 1.3-5.6-4.3-3.9 5.7-.6z" />
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5.2M12 7.8v.1" />
    </>
  ),
  alert: (
    <>
      <path d="M12 4.2 20.6 19H3.4z" />
      <path d="M12 10v4.2M12 16.6v.1" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof paths;
export const iconNames = Object.keys(paths) as IconName[];

const mirrored: ReadonlySet<IconName> = new Set(["chevronEnd", "return"]);

type Props = {
  name: IconName;
  size?: number;
  className?: string;
  filled?: boolean;
};

export function Icon({ name, size = 20, className, filled = false }: Props) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={1.25}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={cn(
        "shrink-0",
        mirrored.has(name) && "rtl:-scale-x-100",
        className,
      )}
    >
      {paths[name]}
    </svg>
  );
}
