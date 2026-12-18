import type { ReactNode } from "react";
import { Icon } from "./Icon";

type Item = { title: string; content: ReactNode; open?: boolean };

/** Native disclosure rows (details/summary): keyboard and screen-reader support come for free. */
export function Accordion({ items }: { items: Item[] }) {
  return (
    <div className="border-t border-line">
      {items.map((item) => (
        <details
          key={item.title}
          open={item.open}
          className="group border-b border-line"
        >
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 text-[0.9375rem] font-medium text-onyx [&::-webkit-details-marker]:hidden">
            {item.title}
            <Icon
              name="plus"
              size={18}
              className="transition-transform duration-300 ease-[var(--ease-silk)] group-open:rotate-45"
            />
          </summary>
          <div className="pb-5 text-[0.9375rem] leading-relaxed text-taupe">
            {item.content}
          </div>
        </details>
      ))}
    </div>
  );
}
