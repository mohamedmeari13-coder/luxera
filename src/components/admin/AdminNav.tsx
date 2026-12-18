"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/cn";

export type AdminNavGroup = {
  label: string | null;
  items: Array<{ href: string; label: string }>;
};

/**
 * The admin menu. The current page is marked for screen readers (aria-current) and by eye (a
 * champagne bar). On small screens it folds behind a Menu button.
 */
export function AdminNav({ groups }: { groups: AdminNavGroup[] }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  // The longest menu address the page is under: /admin/settings/payments marks Payments only.
  const matches = (href: string) =>
    href === "/admin"
      ? pathname === "/admin"
      : pathname === href || pathname.startsWith(`${href}/`);
  const best = groups
    .flatMap((group) => group.items.map((item) => item.href))
    .filter(matches)
    .sort((a, b) => b.length - a.length)[0];
  const current = (href: string) => href === best;
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls="admin-menu"
        onClick={() => setOpen((value) => !value)}
        className="h-10 rounded-[var(--radius-control)] border border-stroke px-4 text-sm lg:hidden"
      >
        {open ? "Close menu" : "Menu"}
      </button>
      <nav
        id="admin-menu"
        aria-label="Admin"
        className={cn("flex-col gap-6 lg:flex", open ? "flex" : "hidden")}
      >
        {groups.map((group, index) => (
          <div key={group.label ?? index} className="flex flex-col gap-1">
            {group.label && (
              <p className="px-3 pb-1 text-xs text-taupe">{group.label}</p>
            )}
            <ul className="flex flex-col">
              {group.items.map((item) => {
                const active = current(item.href);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setOpen(false)}
                      className={cn(
                        "block border-s-2 px-3 py-1.5 text-[0.9375rem] transition-colors",
                        active
                          ? "border-champagne bg-ivory font-medium"
                          : "border-transparent text-onyx-soft hover:bg-ivory/60",
                      )}
                    >
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
    </>
  );
}
