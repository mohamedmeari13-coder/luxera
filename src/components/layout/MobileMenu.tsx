"use client";

import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/ui/Icon";
import { NavLink, type NavItem } from "./NavLinks";

type Props = {
  items: NavItem[];
  label: string;
  openLabel: string;
  closeLabel: string;
  /** Shown under the categories: the language and currency choices on phones. */
  extra?: ReactNode;
};

/**
 * The menu on phones and tablets: a button that opens the categories under the header. It closes on
 * Escape, on a click outside, and when a link is followed.
 */
export function MobileMenu({
  items,
  label,
  openLabel,
  closeLabel,
  extra,
}: Props) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [shownPath, setShownPath] = useState(pathname);

  // A new page closes the menu (also when it was reached with the browser's back button).
  if (shownPath !== pathname) {
    setShownPath(pathname);
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    const onClick = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("click", onClick);
    };
  }, [open]);

  return (
    <div ref={root} className="lg:hidden">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={open ? closeLabel : openLabel}
        onClick={() => setOpen((value) => !value)}
        className="-ms-2 flex size-11 items-center justify-center rounded-[var(--radius-control)] text-onyx hover:bg-onyx/[0.04]"
      >
        <Icon name={open ? "close" : "menu"} size={22} />
      </button>
      <nav
        id={panelId}
        aria-label={label}
        hidden={!open}
        onClick={(event) => {
          if ((event.target as Element).closest("a")) setOpen(false);
        }}
        className="page-gutter absolute inset-x-0 top-full z-30 max-h-[calc(100dvh-4rem)] overflow-y-auto border-y border-line bg-pearl pb-8 pt-2 shadow-[0_24px_40px_-24px_rgba(22,19,15,0.35)]"
      >
        <ul className="divide-y divide-line/70">
          {items.map((item) => (
            <li key={item.href} className="py-1">
              <NavLink
                href={item.href}
                exact
                className="flex min-h-12 items-center font-display text-2xl text-onyx aria-[current]:text-gold-ink"
              >
                {item.label}
              </NavLink>
              {item.children && item.children.length > 0 && (
                <ul className="mb-3 flex flex-wrap gap-x-5 gap-y-1 ps-0.5">
                  {item.children.map((child) => (
                    <li key={child.href}>
                      <NavLink
                        href={child.href}
                        className="flex min-h-10 items-center text-[0.9375rem] text-taupe aria-[current]:text-onyx"
                      >
                        {child.label}
                      </NavLink>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
        {extra && <div className="mt-4 border-t border-line pt-4">{extra}</div>}
      </nav>
    </div>
  );
}
