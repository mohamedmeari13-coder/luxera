import "server-only";
import { env } from "@/lib/env";

/** The brand guide is a working page: open on a developer machine, closed on a deployed site unless switched on. */
export function brandGuideIsOpen(): boolean {
  const settings = env();
  return (
    settings.APP_ENV === "local" ||
    settings.APP_ENV === "test" ||
    settings.BRAND_GUIDE_PUBLIC === "true"
  );
}
