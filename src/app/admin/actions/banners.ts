"use server";

import { getDb } from "@/db";
import { locales } from "@/i18n/config";
import { AdminRefused, guarded } from "@/lib/admin/guard";
import { flag, israelTime, text, wholeNumber } from "@/lib/admin/parse";
import { auditStaff } from "@/lib/audit";
import {
  BannerRefused,
  bannerLink,
  deleteBanner,
  saveBanner,
  type BannerInput,
} from "@/lib/content/banners";
import type { FormState } from "@/lib/forms";

const fields = ["headline", "text", "buttonLabel", "altText"] as const;

function values(formData: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of formData.entries())
    if (typeof value === "string" && !key.startsWith("$")) out[key] = value;
  return out;
}

export async function saveBannerAction(
  id: string | null,
  _state: FormState,
  formData: FormData,
): Promise<FormState> {
  return guarded("marketing.manage", async (member) => {
    try {
      const link = bannerLink(text(formData, "linkPath"));
      if (link === "invalid")
        throw new BannerRefused(
          "The link is a page of this shop, for example /shop/rings or /collections/gifts-for-her.",
          "linkPath",
        );
      const mediaId = text(formData, "mediaId");
      const input: BannerInput = {
        id,
        mediaId: /^[0-9a-f-]{36}$/i.test(mediaId) ? mediaId : null,
        linkPath: link,
        isActive: flag(formData, "isActive"),
        startsAt: israelTime(text(formData, "startsAt"), "Start"),
        endsAt: israelTime(text(formData, "endsAt"), "End"),
        sort:
          wholeNumber(formData, "sort", "the position", { optional: true }) ??
          0,
        texts: Object.fromEntries(
          locales.map((locale) => [
            locale,
            Object.fromEntries(
              fields.map((key) => [key, text(formData, `${key}_${locale}`)]),
            ),
          ]),
        ) as BannerInput["texts"],
      };
      const db = await getDb();
      const saved = await saveBanner(db, input, member.id);
      await auditStaff(db, {
        action: saved.created ? "banner.created" : "banner.saved",
        actorUserId: member.id,
        entityType: "banner",
        entityId: saved.id,
        after: {
          active: input.isActive,
          link: input.linkPath,
          startsAt: input.startsAt?.toISOString() ?? null,
          endsAt: input.endsAt?.toISOString() ?? null,
        },
      });
      return {
        status: "done",
        message: input.isActive
          ? "Saved. The banner is on the homepage while inside its dates."
          : "Saved. Not on the homepage until it is switched on.",
      };
    } catch (error) {
      if (error instanceof BannerRefused || error instanceof AdminRefused) {
        const field = error instanceof BannerRefused ? error.field : undefined;
        return {
          status: "error",
          message: error.message,
          fields: field ? { [field]: error.message } : undefined,
          values: values(formData),
        };
      }
      throw error;
    }
  });
}

export async function deleteBannerAction(
  id: string,
  _state: FormState,
  _formData: FormData,
): Promise<FormState> {
  return guarded("marketing.manage", async (member) => {
    const db = await getDb();
    const gone = await deleteBanner(db, id);
    if (gone)
      await auditStaff(db, {
        action: "banner.deleted",
        actorUserId: member.id,
        entityType: "banner",
        entityId: id,
      });
    return "Deleted.";
  });
}
