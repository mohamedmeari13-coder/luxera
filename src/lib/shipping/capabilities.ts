import { carrierCodes, shipmentStatuses } from "@/db/schema/shipping";

/*
 * What each carrier can do from this store, stated once. Safe to import anywhere (no keys, no
 * database). "api" carriers are connected to the carrier's published API; "manual" carriers publish
 * no API, so the owner books the parcel in the carrier's own system and types the tracking number in.
 */

export type CarrierCode = (typeof carrierCodes)[number];
export type ShipmentStatus = (typeof shipmentStatuses)[number];

export type CarrierCapabilities = {
  name: string;
  /** Domestic (Israel) or worldwide. */
  reach: "israel" | "international";
  /** Connected to the carrier's API, or booked by hand in the carrier's own system. */
  booking: "api" | "manual";
  rates: boolean;
  labels: boolean;
  tracking: boolean;
  /** The carrier can void a label it issued. */
  cancellation: boolean;
  /** Return labels (customer to store). */
  returns: boolean;
  /** The carrier can tell the store about tracking changes as they happen. */
  webhooks: boolean;
  pickupPoints: boolean;
  /** Why something is not connected, in plain words, for the status screen. */
  note?: string;
};

export const carrierCapabilities: Record<CarrierCode, CarrierCapabilities> = {
  hfd: {
    name: "HFD",
    reach: "israel",
    booking: "manual",
    rates: false,
    labels: false,
    tracking: false,
    cancellation: false,
    returns: false,
    webhooks: false,
    pickupPoints: false,
    note: "HFD gives its API documentation and test account only to business customers. Until then: book in HFD's own system, prices are the store's own rates.",
  },
  israel_post: {
    name: "Israel Post",
    reach: "israel",
    booking: "manual",
    rates: false,
    labels: false,
    tracking: false,
    cancellation: false,
    returns: false,
    webhooks: false,
    pickupPoints: false,
    note: "Israel Post publishes no API for shops. Book in Israel Post's own system; prices are the store's own rates.",
  },
  dhl_express: {
    name: "DHL Express",
    reach: "international",
    booking: "api",
    rates: true,
    labels: true,
    tracking: true,
    cancellation: false,
    returns: false,
    webhooks: false,
    pickupPoints: false,
    note: "MyDHL API has no call to void a label: an unused label is simply not handed over (DHL bills on pickup). Returns are booked in MyDHL.",
  },
  ups: {
    name: "UPS",
    reach: "international",
    booking: "api",
    rates: true,
    labels: true,
    tracking: true,
    cancellation: true,
    returns: true,
    webhooks: true,
    pickupPoints: false,
  },
  fedex: {
    name: "FedEx",
    reach: "international",
    booking: "api",
    rates: true,
    labels: true,
    tracking: true,
    cancellation: true,
    returns: true,
    webhooks: true,
    pickupPoints: false,
  },
};

export function isCarrierCode(value: string): value is CarrierCode {
  return (carrierCodes as readonly string[]).includes(value);
}

/**
 * The carrier's public tracking page for a number, or the carrier's home page when it publishes no
 * stable tracking address (the customer types the number there).
 */
export function trackingLink(
  code: CarrierCode,
  trackingNumber: string,
): { url: string; direct: boolean } {
  const n = encodeURIComponent(trackingNumber);
  switch (code) {
    case "dhl_express":
      return {
        url: `https://www.dhl.com/global-en/home/tracking/tracking-express.html?submit=1&tracking-id=${n}`,
        direct: true,
      };
    case "ups":
      return { url: `https://www.ups.com/track?tracknum=${n}`, direct: true };
    case "fedex":
      return {
        url: `https://www.fedex.com/fedextrack/?trknbr=${n}`,
        direct: true,
      };
    case "hfd":
      return { url: "https://www.hfd.co.il/", direct: false };
    case "israel_post":
      return { url: "https://israelpost.co.il/", direct: false };
  }
}

/** A parcel that has reached one of these will not move again. */
export const finalStatuses: readonly ShipmentStatus[] = [
  "delivered",
  "returned_to_sender",
  "cancelled",
];

/** A label that the carrier has not yet picked up can still be cancelled. */
export const cancellableStatuses: readonly ShipmentStatus[] = [
  "pending",
  "label_created",
  "registered",
];
