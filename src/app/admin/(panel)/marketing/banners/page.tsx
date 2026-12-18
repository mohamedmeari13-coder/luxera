import type { Metadata } from "next";
import Link from "next/link";
import {
  deleteBannerAction,
  saveBannerAction,
} from "@/app/admin/actions/banners";
import { BannerForm } from "@/components/admin/ContentForms";
import { AdminForm } from "@/components/admin/forms";
import {
  Empty,
  NoAccess,
  PageHeader,
  Panel,
  Pill,
  dateTime,
  table,
} from "@/components/admin/ui";
import { getDb } from "@/db";
import * as s from "@/db/schema";
import { inArray } from "drizzle-orm";
import { localizePath } from "@/i18n/negotiate";
import { israelInput } from "@/lib/admin/parse";
import { BANNERS_SHOWN, adminBanners } from "@/lib/content/banners";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Homepage banners" };

const empty = { headline: "", text: "", buttonLabel: "", altText: "" };

export default async function BannersPage() {
  const member = await requireStaff();
  if (!can(member, "marketing.manage"))
    return <NoAccess what="homepage banners" />;
  const db = await getDb();
  const banners = await adminBanners(db);
  const photos = banners.length
    ? await db
        .select({
          id: s.mediaFiles.id,
          width: s.mediaFiles.width,
          height: s.mediaFiles.height,
        })
        .from(s.mediaFiles)
        .where(
          inArray(
            s.mediaFiles.id,
            banners.map((banner) => banner.mediaId),
          ),
        )
    : [];
  const now = new Date();
  const showing = banners.filter(
    (banner) =>
      banner.isActive &&
      (!banner.startsAt || banner.startsAt <= now) &&
      (!banner.endsAt || banner.endsAt > now),
  );
  return (
    <>
      <PageHeader
        title="Homepage banners"
        description={`Wide photos with a headline at the top of the homepage, for a new collection, a season or a sale. Up to ${BANNERS_SHOWN} show at once, in order of position, under the brand name.`}
        actions={
          <Link
            href={localizePath("en", "/")}
            className={table.link}
            target="_blank"
          >
            Open the homepage
          </Link>
        }
      />
      <p className="text-[0.9375rem]">
        {showing.length === 0
          ? "No banner is on the homepage now."
          : `${showing.length} ${showing.length === 1 ? "banner is" : "banners are"} on the homepage now${showing.length > BANNERS_SHOWN ? `; only the first ${BANNERS_SHOWN} show` : ""}.`}
      </p>
      <Panel title="Add a banner">
        <BannerForm
          action={saveBannerAction.bind(null, null)}
          submit="Add banner"
          resetOnDone
          initial={{
            photo: null,
            linkPath: "",
            isActive: false,
            startsAt: "",
            endsAt: "",
            sort: (banners.at(-1)?.sort ?? 0) + 10,
            texts: { en: empty, ar: empty, he: empty },
          }}
        />
      </Panel>
      {banners.length === 0 ? (
        <Empty>No banners yet.</Empty>
      ) : (
        <ul className="flex flex-col gap-3">
          {banners.map((banner) => {
            const live = showing.includes(banner);
            const photo = photos.find((p) => p.id === banner.mediaId) ?? null;
            return (
              <li
                key={banner.id}
                className="rounded-[var(--radius-control)] border border-line bg-ivory"
              >
                <details>
                  <summary className="flex cursor-pointer flex-wrap items-baseline gap-x-3 gap-y-1 px-5 py-4">
                    <span className="font-medium">
                      {banner.texts.en.headline || "Banner"}
                    </span>
                    {live ? (
                      <Pill tone="emerald">On the homepage</Pill>
                    ) : banner.isActive &&
                      banner.startsAt &&
                      banner.startsAt > now ? (
                      <Pill tone="topaz">
                        From {dateTime.format(banner.startsAt)}
                      </Pill>
                    ) : banner.isActive ? (
                      <Pill>Ended</Pill>
                    ) : (
                      <Pill>Off</Pill>
                    )}
                    {banner.linkPath && (
                      <span className="text-sm text-taupe" dir="ltr">
                        {banner.linkPath}
                      </span>
                    )}
                  </summary>
                  <div className="flex flex-col gap-5 border-t border-line px-5 py-5">
                    <BannerForm
                      action={saveBannerAction.bind(null, banner.id)}
                      submit="Save banner"
                      initial={{
                        photo,
                        linkPath: banner.linkPath ?? "",
                        isActive: banner.isActive,
                        startsAt: israelInput(banner.startsAt),
                        endsAt: israelInput(banner.endsAt),
                        sort: banner.sort,
                        texts: banner.texts,
                      }}
                    />
                    <AdminForm
                      action={deleteBannerAction.bind(null, banner.id)}
                      submit="Delete banner"
                      variant="outline"
                      confirm="The banner is removed. Its photo stays stored. This cannot be undone."
                    />
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
