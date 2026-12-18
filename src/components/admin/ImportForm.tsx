"use client";

import { useActionState } from "react";
import {
  importCatalogAction,
  type ImportState,
} from "@/app/admin/actions/catalog-import";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";

const idle: ImportState = { status: "idle" };

export function ImportForm() {
  const [state, action, pending] = useActionState(importCatalogAction, idle);
  const summary = state.summary;
  return (
    <form action={action} className="flex flex-col gap-4">
      <label className="flex flex-col gap-1 text-sm font-medium">
        CSV file
        <input
          type="file"
          name="file"
          accept=".csv,text/csv"
          required
          className="text-[0.9375rem] file:me-3 file:h-9 file:rounded-[var(--radius-control)] file:border file:border-onyx file:bg-transparent file:px-4 file:text-sm"
        />
      </label>
      <div className="flex flex-wrap gap-3">
        <Button
          type="submit"
          name="intent"
          value="check"
          size="sm"
          variant="outline"
          busy={pending}
        >
          Check the file
        </Button>
        <Button
          type="submit"
          name="intent"
          value="apply"
          size="sm"
          busy={pending}
        >
          Import
        </Button>
      </div>
      {state.message && (
        <Notice tone={state.status === "error" ? "garnet" : "emerald"}>
          {state.message}
        </Notice>
      )}
      {summary && (
        <div className="flex flex-col gap-3 text-[0.9375rem]">
          <p>
            {summary.rows} {summary.rows === 1 ? "row" : "rows"}:{" "}
            {summary.newProducts} new{" "}
            {summary.newProducts === 1 ? "piece" : "pieces"},{" "}
            {summary.newVariants} new{" "}
            {summary.newVariants === 1 ? "variant" : "variants"},{" "}
            {summary.updatedVariants}{" "}
            {summary.updatedVariants === 1 ? "variant" : "variants"} updated,{" "}
            {summary.stockChanges} stock{" "}
            {summary.stockChanges === 1 ? "count" : "counts"} changed
            {state.applied ? "." : " (if imported)."}
          </p>
          {summary.notes.length > 0 && (
            <ul className="list-disc ps-5 text-taupe">
              {summary.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
          {summary.errors.length > 0 && (
            <ul className="list-disc ps-5 text-garnet">
              {summary.errors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </form>
  );
}
