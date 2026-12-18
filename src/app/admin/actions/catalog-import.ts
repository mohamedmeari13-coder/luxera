"use server";

import { refresh } from "next/cache";
import { getDb } from "@/db";
import { importCatalog, type ImportSummary } from "@/lib/admin/catalog-csv";
import { can } from "@/lib/staff/core";
import { staffWith } from "@/lib/staff/session";

export type ImportState = {
  status: "idle" | "error" | "done";
  message?: string;
  summary?: ImportSummary;
  applied?: boolean;
};

const MAX_BYTES = 900 * 1024;

export async function importCatalogAction(
  _state: ImportState,
  formData: FormData,
): Promise<ImportState> {
  const member = await staffWith("products.edit");
  if (!member)
    return {
      status: "error",
      message: "Your role does not include editing products.",
    };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0)
    return { status: "error", message: "Choose a CSV file." };
  if (file.size > MAX_BYTES)
    return {
      status: "error",
      message:
        "The file is larger than 900 KB. Split it into smaller files (for example by category).",
    };
  const text = await file.text();
  const apply = formData.get("intent") === "apply";
  const summary = await importCatalog(await getDb(), text, {
    dryRun: !apply,
    mayCost: can(member, "products.costs"),
    mayStock: can(member, "inventory.adjust"),
    actorUserId: member.id,
  });
  if (summary.errors.length)
    return {
      status: "error",
      message: "Nothing was changed. Fix these rows in the file and try again.",
      summary,
    };
  if (apply) refresh();
  return {
    status: "done",
    message: apply
      ? "Imported. New pieces are drafts until you publish them."
      : "The file is ready to import. Nothing has been changed yet.",
    summary,
    applied: apply,
  };
}
