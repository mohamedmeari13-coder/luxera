"use server";

import { getDb } from "@/db";
import { guarded } from "@/lib/admin/guard";
import { text } from "@/lib/admin/parse";
import { auditStaff } from "@/lib/audit";
import type { FormState } from "@/lib/forms";
import {
  SEARCH_KEY,
  verificationCode,
  type SearchSettings,
} from "@/lib/search/settings";
import { writeSetting } from "@/lib/tax/settings";

export async function saveSearchSettingsAction(
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = {
    google: text(formData, "google"),
    bing: text(formData, "bing"),
    profiles: text(formData, "profiles"),
  };
  const google = verificationCode(values.google);
  const bing = verificationCode(values.bing);
  const fields: Record<string, string> = {};
  if (google === "invalid")
    fields.google =
      "Paste the code from Search Console, or the whole tag it shows.";
  if (bing === "invalid")
    fields.bing =
      "Paste the code from Bing Webmaster Tools, or the whole tag it shows.";
  const profiles = values.profiles
    .split(/\s+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const badProfile = profiles.find((link) => {
    try {
      return new URL(link).protocol !== "https:";
    } catch {
      return true;
    }
  });
  if (badProfile)
    fields.profiles = `Each link starts with https://. Check "${badProfile.slice(0, 60)}".`;
  else if (profiles.length > 8) fields.profiles = "Up to 8 links.";
  if (Object.keys(fields).length > 0)
    return { status: "error", fields, values };
  return guarded("content.edit", async (member) => {
    const db = await getDb();
    const value: SearchSettings = {
      googleVerification: google as string | null,
      bingVerification: bing as string | null,
      profiles,
    };
    await writeSetting(db, SEARCH_KEY, value, member.id);
    await auditStaff(db, {
      action: "search_settings.changed",
      actorUserId: member.id,
      entityType: "setting",
      entityId: SEARCH_KEY,
      after: value,
    });
    return value.googleVerification || value.bingVerification
      ? "Saved. The code is in every page now: go back to the tool and press Verify."
      : "Saved.";
  });
}
