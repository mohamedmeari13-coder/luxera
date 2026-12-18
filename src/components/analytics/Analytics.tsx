"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useReportWebVitals } from "next/web-vitals";
import { useEffect, useRef, useState, useTransition } from "react";
import { saveConsent } from "@/app/actions/consent";
import { Button } from "@/components/ui/Button";
import type { Consent } from "@/lib/analytics/consent";
import {
  CONSENT_OPEN_EVENT,
  configure,
  forgetToolCookies,
  track,
  trackVital,
} from "./track";

type Labels = {
  title: string;
  intro: string;
  statistics: string;
  statisticsHint: string;
  advertising: string;
  advertisingHint: string;
  acceptAll: string;
  necessaryOnly: string;
  choose: string;
  save: string;
  policy: string;
  localNote: string;
};

/**
 * The cookie question and the measuring it allows. Shown until answered, and again from
 * "Cookie settings" in the footer. It doesn't block the page: shopping works whatever the answer.
 */
export function Analytics({
  setup,
  initial,
  labels,
  policyHref,
}: {
  setup: {
    ga4: string | null;
    metaPixel: string | null;
    mode: "local" | "live";
  };
  initial: Consent | null;
  labels: Labels;
  policyHref: string | null;
}) {
  const [consent, setConsent] = useState<Consent | null>(initial);
  const [open, setOpen] = useState(initial === null);
  const [choosing, setChoosing] = useState(false);
  const [pending, startTransition] = useTransition();
  const pathname = usePathname();
  const heading = useRef<HTMLHeadingElement>(null);
  const statistics = setup.mode === "local" || setup.ga4 !== null;
  const advertising = setup.mode === "local" || setup.metaPixel !== null;

  useEffect(() => {
    configure(setup, consent);
  }, [setup, consent]);

  // Page speed as this visitor felt it; sent like any event, only with statistics consent.
  useReportWebVitals(trackVital);

  // One view per address; a repeated run of the effect (React does this in development) is ignored.
  const lastPath = useRef<string | null>(null);
  useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    track("page_view");
  }, [pathname]);

  useEffect(() => {
    const reopen = () => {
      setOpen(true);
      setChoosing(true);
      requestAnimationFrame(() => heading.current?.focus());
    };
    window.addEventListener(CONSENT_OPEN_EVENT, reopen);
    return () => window.removeEventListener(CONSENT_OPEN_EVENT, reopen);
  }, []);

  const answer = (analytics: boolean, marketing: boolean) =>
    startTransition(async () => {
      const before = consent;
      const saved = await saveConsent(analytics, marketing);
      const withdrawn =
        before &&
        ((before.analytics && !saved.analytics) ||
          (before.marketing && !saved.marketing));
      if (withdrawn && setup.mode === "live") {
        // Tools already running can't be unloaded: their cookies go, and the page starts afresh.
        forgetToolCookies();
        window.location.reload();
        return;
      }
      setConsent(saved);
      setOpen(false);
      setChoosing(false);
    });

  if (!open) return null;
  return (
    <section
      aria-labelledby="consent-title"
      className="fixed inset-x-3 bottom-3 z-40 flex max-h-[85vh] flex-col gap-4 overflow-y-auto border border-line bg-ivory p-5 text-onyx shadow-[0_8px_30px_rgba(43,36,28,0.12)] sm:inset-x-auto sm:start-6 sm:bottom-6 sm:max-w-md"
    >
      <h2
        id="consent-title"
        ref={heading}
        tabIndex={-1}
        className="font-display text-2xl focus:outline-none"
      >
        {labels.title}
      </h2>
      <p className="text-sm leading-relaxed text-onyx/85">
        {labels.intro}{" "}
        {policyHref && (
          <Link
            href={policyHref}
            className="underline decoration-gold-ink underline-offset-4"
          >
            {labels.policy}
          </Link>
        )}
      </p>
      {setup.mode === "local" && (
        <p className="text-xs text-taupe">{labels.localNote}</p>
      )}
      {choosing ? (
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            answer(
              data.get("statistics") === "on",
              data.get("advertising") === "on",
            );
          }}
        >
          {statistics && (
            <label className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                name="statistics"
                defaultChecked={consent?.analytics ?? false}
                className="mt-0.5 size-4 accent-onyx"
              />
              <span className="flex flex-col gap-0.5">
                <span className="font-medium">{labels.statistics}</span>
                <span className="text-taupe">{labels.statisticsHint}</span>
              </span>
            </label>
          )}
          {advertising && (
            <label className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                name="advertising"
                defaultChecked={consent?.marketing ?? false}
                className="mt-0.5 size-4 accent-onyx"
              />
              <span className="flex flex-col gap-0.5">
                <span className="font-medium">{labels.advertising}</span>
                <span className="text-taupe">{labels.advertisingHint}</span>
              </span>
            </label>
          )}
          <Button
            type="submit"
            variant="solid"
            busy={pending}
            className="self-start"
          >
            {labels.save}
          </Button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="solid"
            disabled={pending}
            onClick={() => answer(statistics, advertising)}
          >
            {labels.acceptAll}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => answer(false, false)}
          >
            {labels.necessaryOnly}
          </Button>
          <button
            type="button"
            onClick={() => setChoosing(true)}
            className="text-sm underline decoration-line underline-offset-4 hover:decoration-gold-ink"
          >
            {labels.choose}
          </button>
        </div>
      )}
    </section>
  );
}

/** The footer link that brings the cookie question back. */
export function CookieSettingsButton({ label }: { label: string }) {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event(CONSENT_OPEN_EVENT))}
      className="text-start hover:text-onyx hover:underline"
    >
      {label}
    </button>
  );
}

/** Sends one shop event when the page it sits on is shown (once per page load). */
export function TrackEvent({
  name,
  params,
  once,
}: {
  name: Parameters<typeof track>[0];
  params: Parameters<typeof track>[1];
  /** A key kept in this browser so the event is sent only the first time (a purchase). */
  once?: string;
}) {
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    if (once) {
      const key = `lx_tracked_${once}`;
      try {
        if (window.localStorage.getItem(key)) return;
        window.localStorage.setItem(key, "1");
      } catch {
        /* Private mode without storage: sent, at most once per page load. */
      }
    }
    track(name, params);
    // Sent once for this page; later re-renders don't repeat it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
