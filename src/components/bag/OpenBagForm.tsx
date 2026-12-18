"use client";

import { useActionState } from "react";
import { openBagFromLink } from "@/app/actions/bag";
import { FormMessage } from "@/components/account/FormParts";
import { Button } from "@/components/ui/Button";
import type { Locale } from "@/i18n/config";
import { idleForm } from "@/lib/forms";

export function OpenBagForm({
  locale,
  c,
  k,
  label,
}: {
  locale: Locale;
  c: string;
  k: string;
  label: string;
}) {
  const [state, action, pending] = useActionState(openBagFromLink, idleForm);
  if (state.status === "error") return <FormMessage state={state} />;
  return (
    <form action={action}>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="c" value={c} />
      <input type="hidden" name="k" value={k} />
      <Button type="submit" disabled={pending}>
        {label}
      </Button>
    </form>
  );
}
