import { Notice } from "@/components/ui/Notice";
import { intlLocale, type Locale } from "@/i18n/config";
import { fill } from "@/i18n/dictionaries";
import { cn } from "@/lib/cn";
import type { ShipmentStatus } from "@/lib/shipping/capabilities";

/*
 * An order's parcels as the customer sees them: where each one stands, the carrier's own delivery
 * estimate (never ours), the tracking number with a way to follow it on the carrier's site, and the
 * history the carrier reported. Carriers write their updates in English; they are shown as written.
 */

export type ParcelView = {
  id: string;
  isReturn: boolean;
  carrierName: string;
  status: ShipmentStatus;
  trackingNumber: string | null;
  tracking: { url: string; direct: boolean } | null;
  estimateFrom: string | null;
  estimateTo: string | null;
  deliveredAt: Date | null;
  events: Array<{
    id: string;
    status: ShipmentStatus;
    /** The carrier's words; null for the store's own entries (shown by status instead). */
    description: string | null;
    location: string | null;
    occurredAt: Date;
  }>;
};

export type ParcelLabels = {
  title: string;
  parcel: string;
  returnParcel: string;
  trackingNumber: string;
  trackDirect: string;
  trackSite: string;
  carrierEstimate: string;
  carrierEstimateRange: string;
  deliveredOn: string;
  history: string;
  carrierWords: string;
  statuses: Record<ShipmentStatus, string>;
};

/** The road a parcel travels, in order. Problems and returns step off it. */
const road: ShipmentStatus[] = [
  "registered",
  "in_transit",
  "out_for_delivery",
  "delivered",
];

function day(date: string, locale: Locale) {
  return new Intl.DateTimeFormat(intlLocale[locale], {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}

function moment(date: Date, locale: Locale) {
  return new Intl.DateTimeFormat(intlLocale[locale], {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Jerusalem",
    timeZoneName: "short",
  }).format(date);
}

export function ParcelTracking({
  parcels,
  labels,
  locale,
}: {
  parcels: ParcelView[];
  labels: ParcelLabels;
  locale: Locale;
}) {
  if (parcels.length === 0) return null;
  const outbound = parcels.filter((parcel) => !parcel.isReturn);
  return (
    <section aria-labelledby="tracking-title" className="flex flex-col gap-6">
      <h2 id="tracking-title" className="font-display text-2xl text-onyx">
        {labels.title}
      </h2>
      <ol className="flex flex-col">
        {parcels.map((parcel) => {
          const position = road.indexOf(
            parcel.status === "label_created" || parcel.status === "pending"
              ? "registered"
              : parcel.status,
          );
          const offRoad = position === -1;
          const heading = parcel.isReturn
            ? labels.returnParcel
            : outbound.length > 1
              ? fill(labels.parcel, { n: outbound.indexOf(parcel) + 1 })
              : null;
          const carrier = parcel.carrierName;
          return (
            <li
              key={parcel.id}
              className="flex flex-col gap-5 border-t border-onyx/80 py-6"
            >
              <div className="flex flex-col gap-1">
                {heading && <p className="text-sm text-taupe">{heading}</p>}
                <p className="font-display text-2xl text-onyx">
                  {labels.statuses[parcel.status]}
                </p>
                {parcel.status === "delivered" && parcel.deliveredAt ? (
                  <p className="text-[0.9375rem] text-onyx/85">
                    {fill(labels.deliveredOn, {
                      date: day(
                        parcel.deliveredAt.toISOString().slice(0, 10),
                        locale,
                      ),
                    })}
                  </p>
                ) : parcel.estimateFrom && parcel.estimateTo ? (
                  <p className="text-[0.9375rem] text-onyx/85">
                    {parcel.estimateFrom === parcel.estimateTo
                      ? fill(labels.carrierEstimate, {
                          carrier,
                          date: day(parcel.estimateFrom, locale),
                        })
                      : fill(labels.carrierEstimateRange, {
                          carrier,
                          from: day(parcel.estimateFrom, locale),
                          to: day(parcel.estimateTo, locale),
                        })}
                  </p>
                ) : null}
              </div>

              {offRoad ? (
                parcel.status === "exception" && (
                  <Notice tone="topaz">{labels.statuses.exception}</Notice>
                )
              ) : (
                <ol aria-hidden="true" className="grid grid-cols-4 gap-1.5">
                  {road.map((stage, index) => (
                    <li key={stage} className="flex flex-col gap-2">
                      <span
                        className={cn(
                          "h-1",
                          index <= position ? "bg-gold-ink" : "bg-line",
                        )}
                      />
                      <span
                        className={cn(
                          "text-xs leading-snug",
                          index === position ? "text-onyx" : "text-taupe",
                        )}
                      >
                        {labels.statuses[stage]}
                      </span>
                    </li>
                  ))}
                </ol>
              )}

              {parcel.trackingNumber && (
                <div className="flex flex-col gap-1.5">
                  <p className="text-sm text-taupe">
                    {fill(labels.trackingNumber, { carrier })}
                  </p>
                  <p
                    dir="ltr"
                    className="w-fit select-all font-sans text-lg tabular-nums tracking-wide text-onyx"
                  >
                    {parcel.trackingNumber}
                  </p>
                  {parcel.tracking && (
                    <a
                      href={parcel.tracking.url}
                      rel="noopener noreferrer"
                      target="_blank"
                      className="w-fit text-[0.9375rem] text-gold-ink underline decoration-1 underline-offset-4 hover:text-onyx"
                    >
                      {fill(
                        parcel.tracking.direct
                          ? labels.trackDirect
                          : labels.trackSite,
                        { carrier },
                      )}
                    </a>
                  )}
                </div>
              )}

              {parcel.events.length > 0 && (
                <details className="group flex flex-col">
                  <summary className="w-fit cursor-pointer text-[0.9375rem] text-onyx underline decoration-line decoration-1 underline-offset-4 hover:decoration-onyx">
                    {labels.history}
                  </summary>
                  <ol className="mt-4 flex flex-col gap-3 border-s border-line ps-4">
                    {parcel.events.map((event) => (
                      <li key={event.id} className="flex flex-col gap-0.5">
                        <p className="text-sm tabular-nums text-taupe">
                          {moment(event.occurredAt, locale)}
                        </p>
                        <p className="text-[0.9375rem] text-onyx">
                          {event.description ? (
                            <bdi>{event.description}</bdi>
                          ) : (
                            labels.statuses[event.status]
                          )}
                        </p>
                        {event.location && (
                          <p className="text-sm text-taupe">
                            <bdi>{event.location}</bdi>
                          </p>
                        )}
                      </li>
                    ))}
                  </ol>
                  <p className="mt-3 text-sm text-taupe">
                    {fill(labels.carrierWords, { carrier })}
                  </p>
                </details>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
