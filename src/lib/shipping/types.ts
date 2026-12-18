import type { ProviderEnvironment } from "@/db/schema/_shared";
import type { CurrencyCode } from "@/lib/money/currencies";
import type { CarrierCode, ShipmentStatus } from "./capabilities";

/*
 * The one interface every connected carrier implements. Adapters only talk to the carrier and
 * translate its answers; the shipping engine (core.ts) decides what to store and what the customer
 * sees. An adapter never makes up a price, a date or a status: when the carrier does not answer, it
 * throws, and the engine shows nothing rather than a guess.
 */

/** Millimetres and grams, whole numbers. */
export type Parcel = {
  weightGrams: number;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
};

/** A sender or receiver. */
export type Party = {
  name: string;
  company?: string;
  phone: string;
  email?: string;
  line1: string;
  line2?: string;
  city: string;
  region?: string;
  postalCode?: string;
  countryCode: string;
};

/** One line of the customs declaration. */
export type Commodity = {
  sku: string;
  description: string;
  quantity: number;
  /** Per piece, in the declaration currency. */
  unitValueMinor: number;
  /** Per piece. */
  weightGrams: number;
  hsCode: string | null;
  originCountry: string | null;
};

export type QuoteInput = {
  origin: Party;
  destination: Pick<
    Party,
    "line1" | "city" | "postalCode" | "region" | "countryCode"
  > & { name?: string };
  parcel: Parcel;
  /** What is inside, for customs and rate rules. */
  contentsValueMinor: number;
  currency: CurrencyCode;
  commodities: Commodity[];
  /** YYYY-MM-DD, the day the parcel would be handed over. */
  shipDate: string;
  incoterm: "DAP" | "DDP";
};

export type CarrierQuote = {
  service: string;
  serviceName: string | null;
  amountMinor: number;
  currency: CurrencyCode;
  /** YYYY-MM-DD, only as the carrier states it. */
  estimateFrom: string | null;
  estimateTo: string | null;
  transitDays: number | null;
};

export type ShipmentInput = QuoteInput & {
  /** Our order number, printed on the label as the reference. */
  reference: string;
  service: string;
  /** Who sends and who receives: for a return the customer sends to the store. */
  shipper: Party;
  receiver: Party;
  direction: "outbound" | "return";
};

export type CarrierDocument = {
  kind: "label" | "customs_invoice";
  contentType:
    "application/pdf" | "image/gif" | "image/png" | "application/zpl";
  data: Buffer;
};

export type CreatedShipment = {
  trackingNumber: string;
  carrierShipmentId: string;
  documents: CarrierDocument[];
  estimateFrom: string | null;
  estimateTo: string | null;
};

export type TrackingEvent = {
  status: ShipmentStatus;
  /** The carrier's own code for the event, kept to tell repeated reports apart. */
  code: string;
  description: string;
  location: string | null;
  occurredAt: Date;
};

export type TrackingResult = {
  /** False when the carrier does not (yet) know the number. */
  found: boolean;
  events: TrackingEvent[];
  estimateFrom: string | null;
  estimateTo: string | null;
};

/**
 * What a carrier's push message proves: only that the carrier says something changed for these
 * numbers. The engine then asks the carrier's tracking API itself, so a forged push changes nothing.
 */
export type TrackingNudge =
  | { ok: true; eventId: string; trackingNumbers: string[]; type: string }
  | { ok: false; status: number; reason: string };

export type CarrierWebhookRequest = {
  headers: Headers;
  rawBody: string;
};

export interface CarrierAdapter {
  readonly code: CarrierCode;
  readonly mode: ProviderEnvironment;
  quote(input: QuoteInput): Promise<CarrierQuote[]>;
  createShipment(input: ShipmentInput): Promise<CreatedShipment>;
  /** Voids a label not yet picked up. Absent when the carrier has no such call. */
  cancelShipment?(shipment: {
    trackingNumber: string;
    carrierShipmentId: string | null;
    originCountry: string;
  }): Promise<void>;
  track(trackingNumber: string): Promise<TrackingResult>;
  /** Asks the carrier to push tracking changes for a number (UPS Track Alert). */
  subscribe?(trackingNumber: string, countryCode: string): Promise<void>;
  parseWebhook?(request: CarrierWebhookRequest): TrackingNudge;
}

/** The carrier refused or could not be reached. `retryable` when trying later may work. */
export class CarrierError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "CarrierError";
  }
}
