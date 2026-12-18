"use server";

import { getDb } from "@/db";
import { guarded } from "@/lib/admin/guard";
import { text } from "@/lib/admin/parse";
import type { FormState } from "@/lib/forms";
import { moderateReview } from "@/lib/reviews/core";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function approveReviewAction(
  id: string,
  _state: FormState,
  _formData: FormData,
): Promise<FormState> {
  if (!UUID.test(id)) return { status: "error", message: "Not found." };
  return guarded("reviews.moderate", async (member) => {
    await moderateReview(await getDb(), {
      reviewId: id,
      decision: "approved",
      reason: null,
      staffId: member.id,
    });
    return "Published. It shows on the piece's page now.";
  });
}

export async function rejectReviewAction(
  id: string,
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  if (!UUID.test(id)) return { status: "error", message: "Not found." };
  const reason = text(formData, "reason").slice(0, 300);
  if (!reason)
    return {
      status: "error",
      message: "Write why first, for the record. The customer doesn't see it.",
    };
  return guarded("reviews.moderate", async (member) => {
    await moderateReview(await getDb(), {
      reviewId: id,
      decision: "rejected",
      reason,
      staffId: member.id,
    });
    return "Not published. It is kept here with your reason.";
  });
}
