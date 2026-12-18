import type { AddressSnapshot } from "@/db/schema/commerce";
import type { Locale } from "@/i18n/config";
import { countryName } from "@/lib/geo/names";

/** An address as it would be written on a parcel. */
export function AddressLines({
  address,
  locale,
  className,
}: {
  address: AddressSnapshot;
  locale: Locale;
  className?: string;
}) {
  const cityLine = [address.postalCode, address.city].filter(Boolean).join(" ");
  const lines = [
    address.company,
    address.line1,
    address.line2,
    cityLine,
    address.region,
    countryName(address.countryCode, locale),
  ].filter(Boolean);
  // Each line keeps its own direction (<bdi>), so "Rothschild Blvd 22" reads left to right on a
  // Hebrew page while the block stays aligned with the page.
  return (
    <address
      className={
        className ?? "not-italic text-[0.9375rem] leading-relaxed text-onyx/85"
      }
    >
      <span className="block font-medium text-onyx">
        <bdi>{address.fullName}</bdi>
      </span>
      {lines.map((line, index) => (
        <span key={index} className="block">
          <bdi>{line}</bdi>
        </span>
      ))}
      {address.phone && (
        <span className="block tabular-nums">
          <bdi dir="ltr">{address.phone}</bdi>
        </span>
      )}
    </address>
  );
}
