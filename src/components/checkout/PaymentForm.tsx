"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { startPayment, type PayState } from "@/app/actions/payment";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import type { Locale } from "@/i18n/config";
import { fill } from "@/i18n/fill";

export type ProviderChoice = {
  code: string;
  name: string;
  /** "Card or PayPal", already in the page's language. */
  methods: string;
  note: string;
};

const idle: PayState = { status: "idle" };

/**
 * The payment step: choose a provider, press Pay. The action answers with where to go: a link
 * (followed at once) or, for Tranzila, a form posted to its page. Without JavaScript the same answer
 * is rendered as a link or button to press.
 */
export function PaymentForm({
  locale,
  providers,
  totalMinor,
  labels,
}: {
  locale: Locale;
  providers: ProviderChoice[];
  /** The total on the button; the server checks it is still the total before taking payment. */
  totalMinor: number;
  labels: {
    legend: string;
    pay: string;
    /** "You'll finish on {provider}'s secure payment page…" */
    secure: string;
    redirecting: string;
    continue: string;
  };
}) {
  const [state, action, pending] = useActionState(startPayment, idle);
  const handoff = useRef<HTMLFormElement>(null);
  const [selected, setSelected] = useState(providers[0]?.code ?? "");
  const selectedName =
    providers.find((provider) => provider.code === selected)?.name ??
    providers[0]?.name ??
    "";

  useEffect(() => {
    if (state.status === "redirect") window.location.assign(state.url);
    if (state.status === "post") handoff.current?.submit();
  }, [state]);

  if (state.status === "redirect")
    return (
      <div className="flex flex-col items-start gap-4" role="status">
        <p className="text-[0.9375rem] text-onyx/85">{labels.redirecting}</p>
        <a href={state.url} className={buttonClasses("solid")}>
          {labels.continue}
        </a>
      </div>
    );

  if (state.status === "post")
    return (
      <form
        ref={handoff}
        method="post"
        action={state.url}
        className="flex flex-col items-start gap-4"
        role="status"
      >
        {Object.entries(state.fields).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        <p className="text-[0.9375rem] text-onyx/85">{labels.redirecting}</p>
        <Button type="submit" variant="solid">
          {labels.continue}
        </Button>
      </form>
    );

  return (
    <form action={action} className="flex flex-col gap-5">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="total" value={totalMinor} />
      {state.status === "error" && (
        <Notice tone="garnet">{state.message}</Notice>
      )}
      <fieldset className="flex flex-col gap-3">
        <legend className="sr-only">{labels.legend}</legend>
        {providers.map((provider, index) => (
          <label
            key={provider.code}
            className="flex cursor-pointer items-start gap-4 border border-line bg-ivory px-5 py-4 has-[:checked]:border-onyx has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-gold-ink"
          >
            <input
              type="radio"
              name="provider"
              value={provider.code}
              defaultChecked={index === 0}
              onChange={() => setSelected(provider.code)}
              className="mt-1 size-4 accent-onyx focus-visible:outline-none"
            />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-[0.9375rem] font-medium text-onyx">
                {provider.name}
              </span>
              <span className="text-sm text-taupe">{provider.methods}</span>
              {provider.note && (
                <span className="text-sm text-taupe">{provider.note}</span>
              )}
            </span>
          </label>
        ))}
      </fieldset>
      <p className="max-w-prose text-sm text-taupe">
        {fill(labels.secure, { provider: selectedName })}
      </p>
      <Button
        type="submit"
        variant="foil"
        size="lg"
        busy={pending}
        className="self-start"
      >
        {labels.pay}
      </Button>
    </form>
  );
}
