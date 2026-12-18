"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";

export type NavItem = {
  href: string;
  label: string;
  exact?: boolean;
  children?: NavItem[];
};

/** A link that marks itself as the current page (or the section the page is in). */
export function NavLink({
  href,
  className,
  children,
  exact = false,
}: {
  href: string;
  className?: string;
  children: React.ReactNode;
  exact?: boolean;
}) {
  const pathname = usePathname() ?? "";
  const here = pathname === href;
  const within = !exact && pathname.startsWith(`${href}/`);
  return (
    <Link
      href={href}
      aria-current={here ? "page" : within ? "true" : undefined}
      className={className}
    >
      {children}
    </Link>
  );
}

/** The category bar under the wordmark on large screens. */
export function CategoryBar({
  items,
  label,
}: {
  items: NavItem[];
  label: string;
}) {
  return (
    <nav aria-label={label} className="hidden border-t border-line/60 lg:block">
      <ul className="mx-auto flex h-12 max-w-[var(--container-page)] items-center justify-center gap-9">
        {items.map((item) => (
          <li key={item.href}>
            <NavLink
              href={item.href}
              exact={item.exact}
              className={cn(
                "relative py-3 text-[0.9375rem] text-onyx/85 transition-colors duration-200 hover:text-onyx",
                "after:absolute after:inset-x-0 after:-bottom-px after:h-px after:origin-center after:scale-x-0 after:bg-gold-ink after:transition-transform after:duration-300",
                "hover:after:scale-x-100 aria-[current]:text-onyx aria-[current]:after:scale-x-100",
              )}
            >
              {item.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
