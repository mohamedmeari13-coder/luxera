import Image from "next/image";
import Link from "next/link";
import { ButtonLink } from "@/components/ui/Button";
import type { Locale } from "@/i18n/config";
import { localizePath } from "@/i18n/negotiate";
import { cn } from "@/lib/cn";

type Banner = {
  id: string;
  mediaId: string;
  linkPath: string | null;
  width: number;
  height: number;
  headline: string;
  text: string | null;
  buttonLabel: string | null;
  altText: string;
};

/*
 * The owner's homepage banners, under the brand's opening: each a wide photo beside its headline,
 * the second on the other side, so two or three read as a sequence of moments rather than a slider.
 */
export function HomeBanners({
  banners,
  locale,
}: {
  banners: Banner[];
  locale: Locale;
}) {
  if (banners.length === 0) return null;
  return (
    <section className="page-gutter pb-16 sm:pb-20">
      <div className="mx-auto flex max-w-[var(--container-page)] flex-col gap-16 sm:gap-20">
        {banners.map((banner, index) => {
          const href = banner.linkPath
            ? localizePath(locale, banner.linkPath)
            : null;
          const photo = (
            <Image
              src={`/media/${banner.mediaId}`}
              alt={banner.altText}
              width={banner.width}
              height={banner.height}
              sizes="(min-width: 768px) 58vw, 100vw"
              loading={index === 0 ? "eager" : "lazy"}
              fetchPriority={index === 0 ? "high" : "auto"}
              className="aspect-[3/2] w-full bg-sand object-cover"
            />
          );
          return (
            <article
              key={banner.id}
              className="grid gap-6 md:grid-cols-12 md:items-center md:gap-10"
            >
              <div
                className={cn(
                  "md:col-span-7",
                  index % 2 === 1 && "md:order-2 md:col-start-6",
                )}
              >
                {href ? (
                  <Link href={href} tabIndex={-1}>
                    {photo}
                  </Link>
                ) : (
                  photo
                )}
              </div>
              <div
                className={cn(
                  "flex flex-col items-start gap-4 md:col-span-4",
                  index % 2 === 1
                    ? "md:order-1 md:col-start-1"
                    : "md:col-start-9",
                )}
              >
                <h2 className="font-display text-3xl leading-tight text-onyx md:text-4xl">
                  {href && !banner.buttonLabel ? (
                    <Link
                      href={href}
                      className="underline-offset-6 hover:underline"
                    >
                      {banner.headline}
                    </Link>
                  ) : (
                    banner.headline
                  )}
                </h2>
                {banner.text && (
                  <p className="max-w-[36ch] text-lg leading-relaxed text-taupe">
                    {banner.text}
                  </p>
                )}
                {href && banner.buttonLabel && (
                  <ButtonLink href={href} variant="outline">
                    {banner.buttonLabel}
                  </ButtonLink>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
