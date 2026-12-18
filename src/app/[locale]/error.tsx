"use client";

import { useParams } from "next/navigation";
import { useEffect } from "react";
import { Button } from "@/components/ui/Button";
import { defaultLocale, isLocale } from "@/i18n/config";
import { errorText } from "@/i18n/error-text";
import { fill } from "@/i18n/fill";

/*
 * Shown when a page fails on the server. It never shows the error itself to the visitor; the
 * digest lets staff find the full error in the server log.
 */
export default function PageError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const params = useParams<{ locale?: string }>();
  const locale = isLocale(params.locale) ? params.locale : defaultLocale;
  const t = errorText[locale];

  useEffect(() => {
    console.error("Page error", error.digest ?? "");
  }, [error]);

  return (
    <section className="page-gutter flex flex-1 items-center py-24">
      <div className="mx-auto flex max-w-xl flex-col items-start gap-5">
        <h1 className="text-4xl text-onyx">{t.title}</h1>
        <p className="text-lg text-taupe">{t.body}</p>
        {error.digest && (
          <p className="text-sm text-taupe">
            {fill(t.reference, { code: error.digest })}
          </p>
        )}
        <Button onClick={() => retry()} className="mt-3">
          {t.retry}
        </Button>
      </div>
    </section>
  );
}
