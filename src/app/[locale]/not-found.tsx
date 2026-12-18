import { headers } from "next/headers";
import { ButtonLink } from "@/components/ui/Button";
import { defaultLocale, isLocale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { localizePath } from "@/i18n/negotiate";

/* Not-found pages get no params, so the language comes from the header the proxy sets. */
export default async function NotFound() {
  const fromProxy = (await headers()).get("x-locale");
  const locale = isLocale(fromProxy) ? fromProxy : defaultLocale;
  const dict = getDictionary(locale);
  return (
    <section className="page-gutter flex flex-1 items-center py-24">
      <div className="mx-auto flex max-w-xl flex-col items-start gap-5">
        <h1 className="text-4xl text-onyx">{dict.notFound.title}</h1>
        <p className="text-lg text-taupe">{dict.notFound.body}</p>
        <ButtonLink href={localizePath(locale, "/")} className="mt-3">
          {dict.notFound.action}
        </ButtonLink>
      </div>
    </section>
  );
}
