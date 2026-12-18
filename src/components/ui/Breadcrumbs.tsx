import Link from "next/link";
import { Icon } from "./Icon";

type Crumb = { label: string; href?: string };

/** Where this page sits. The last crumb is the current page and is not a link. */
export function Breadcrumbs({
  items,
  label,
}: {
  items: Crumb[];
  label: string;
}) {
  return (
    <nav aria-label={label}>
      <ol className="flex flex-wrap items-center gap-1.5 text-sm text-taupe">
        {items.map((item, index) => {
          const last = index === items.length - 1;
          return (
            <li
              key={`${item.label}-${index}`}
              className="flex items-center gap-1.5"
            >
              {item.href && !last ? (
                <Link
                  href={item.href}
                  className="underline-offset-4 hover:text-onyx hover:underline"
                >
                  {item.label}
                </Link>
              ) : (
                <span
                  aria-current={last ? "page" : undefined}
                  className={last ? "text-onyx" : undefined}
                >
                  {item.label}
                </span>
              )}
              {!last && (
                <Icon name="chevronEnd" size={14} className="text-stroke" />
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
