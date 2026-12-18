"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { buttonClasses } from "@/components/ui/Button";
import { cn } from "@/lib/cn";

type Result = { ok: boolean; text: string };

/**
 * Adds photos to a piece, one file after another, and says how each went. The server re-draws every
 * photo before keeping it (see src/lib/admin/media.ts).
 */
export function PhotoUploader({ productId }: { productId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Result[]>([]);

  async function upload(files: File[]) {
    setBusy(true);
    const done: Result[] = [];
    setResults([]);
    for (const file of files) {
      const body = new FormData();
      body.set("file", file);
      body.set("productId", productId);
      try {
        const response = await fetch("/api/admin/media", {
          method: "POST",
          body,
        });
        const answer = (await response.json()) as { message?: string };
        done.push({
          ok: response.ok,
          text: answer.message ?? `${file.name}: something went wrong.`,
        });
      } catch {
        done.push({
          ok: false,
          text: `${file.name}: the upload did not finish. Check the connection and try again.`,
        });
      }
      setResults([...done]);
    }
    setBusy(false);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-3">
      <label
        className={cn(
          buttonClasses("outline", "sm"),
          "w-fit cursor-pointer focus-within:outline-2 focus-within:outline-offset-3 focus-within:outline-gold-ink",
          busy && "pointer-events-none opacity-60",
        )}
      >
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp,image/avif"
          multiple
          disabled={busy}
          className="sr-only"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            if (files.length) void upload(files);
          }}
        />
        {busy ? "Adding photos…" : "Add photos"}
      </label>
      <p className="text-sm text-taupe">
        JPEG, PNG or WebP, up to 20 MB each. Square or portrait photos at least
        2000 pixels tall look best. Camera and location details are removed.
      </p>
      {results.length > 0 && (
        <ul role="status" className="flex flex-col gap-1 text-sm">
          {results.map((result, index) => (
            <li
              key={index}
              className={result.ok ? "text-emerald" : "text-garnet"}
            >
              {result.text}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
