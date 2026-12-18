import type { ReactNode } from "react";

/** The frame of the sign-in, sign-up and password pages: a narrow column with a title and intro. */
export function AuthShell({
  title,
  intro,
  children,
  aside,
}: {
  title: string;
  intro?: string;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <div className="page-gutter pb-24 pt-12 sm:pt-16">
      <div className="mx-auto flex max-w-md flex-col gap-8">
        <header className="flex flex-col gap-3">
          <h1 className="font-display text-4xl text-onyx md:text-5xl">
            {title}
          </h1>
          {intro && <p className="text-[0.9375rem] text-taupe">{intro}</p>}
        </header>
        {children}
        {aside && (
          <div className="border-t border-line pt-6 text-[0.9375rem] text-taupe">
            {aside}
          </div>
        )}
      </div>
    </div>
  );
}
