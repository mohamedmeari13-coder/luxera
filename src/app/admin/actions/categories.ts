"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { locales } from "@/i18n/config";
import { deleteCategory, saveCategory } from "@/lib/admin/categories";
import { guarded } from "@/lib/admin/guard";
import { flag, optional, text, wholeNumber } from "@/lib/admin/parse";
import type { FormState } from "@/lib/forms";

export async function saveCategoryAction(
  categoryId: string | null,
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  let saved = "";
  const result = await guarded("products.edit", async (member) => {
    saved = await saveCategory(
      await getDb(),
      categoryId,
      {
        code: text(formData, "code"),
        parentId: optional(formData, "parentId"),
        sort: wholeNumber(formData, "sort", "the position") ?? 0,
        isActive: flag(formData, "isActive"),
        texts: Object.fromEntries(
          locales.map((locale) => [
            locale,
            {
              name: text(formData, `name_${locale}`),
              slug: text(formData, `slug_${locale}`),
              description: text(formData, `description_${locale}`),
              seoTitle: text(formData, `seoTitle_${locale}`),
              seoDescription: text(formData, `seoDescription_${locale}`),
            },
          ]),
        ),
      },
      member.id,
    );
    return "Category saved.";
  });
  if (result.status === "done" && !categoryId)
    redirect(`/admin/categories/${saved}?created=1`);
  return result;
}

export async function deleteCategoryAction(
  categoryId: string,
  _state: FormState,
  _formData: FormData,
): Promise<FormState> {
  const result = await guarded("products.edit", async (member) => {
    await deleteCategory(await getDb(), categoryId, member.id);
  });
  if (result.status === "error") return result;
  redirect("/admin/categories?deleted=1");
}
