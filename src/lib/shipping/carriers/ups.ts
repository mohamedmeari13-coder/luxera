import { createHash, randomUUID } from "node:crypto";
import type { ProviderEnvironment } from "@/db/schema/_shared";
import { toDecimal, toMinor } from "@/lib/payments/http";
import type { ShipmentStatus } from "../capabilities";
import {
  asCurrency,
  basicAuth,
  cachedToken,
  carrierCall,
  centimetres,
  dig,
  isoDate,
  kilograms,
  many,
  text,
  type Fetcher,
} from "../http";
import {
  CarrierError,
  type CarrierAdapter,
  type CarrierQuote,
  type CreatedShipment,
  type Party,
  type QuoteInput,
  type TrackingEvent,
} from "../types";

/*
 * UPS through its REST APIs (OAuth client credentials). Rates: Rating v2409 "Shoptimeintransit".
 * Labels: Shipping v2409 (GIF label; the commercial invoice as PDF abroad). Void: Shipping void.
 * Tracking: Track v1. Pushes: Track Alert v2 subscription, when UPS_*_TRACK_ALERT=true and the
 * webhook address is set in the UPS developer portal. Field names follow UPS's published OpenAPI
 * files (github.com/UPS-API/api-documentation).
 */

export type UpsKeys = {
  CLIENT_ID: string;
  CLIENT_SECRET: string;
  ACCOUNT_NUMBER: string;
  TRACK_ALERT?: string;
};

const base = (mode: ProviderEnvironment) =>
  mode === "live" ? "https://onlinetools.ups.com" : "https://wwwcie.ups.com";

const VERSION = "v2409";

/** UPS service codes do not come back with names; these are UPS's own. */
export const upsServices: Record<string, string> = {
  "01": "UPS Next Day Air",
  "02": "UPS 2nd Day Air",
  "03": "UPS Ground",
  "07": "UPS Worldwide Express",
  "08": "UPS Worldwide Expedited",
  "11": "UPS Standard",
  "54": "UPS Worldwide Express Plus",
  "65": "UPS Worldwide Saver",
};

/** UPS activity status → ours. "M"/"MV" (label made or voided, not yet with UPS) are left out. */
export function upsStatus(
  type: string,
  description: string,
): ShipmentStatus | null {
  switch (type) {
    case "D":
      return "delivered";
    case "X":
      return "exception";
    case "RS":
      return "returned_to_sender";
    case "M":
    case "MV":
      return null;
    case "O":
      return "out_for_delivery";
    default:
      return /out for delivery/i.test(description)
        ? "out_for_delivery"
        : "in_transit";
  }
}

/** UPS's local or GMT date (YYYYMMDD) and time (HHMMSS or HH:MM:SS) → a moment. */
export function upsMoment(
  date: string | undefined,
  time: string | undefined,
  offset = "+00:00",
): Date | null {
  if (!date || !/^\d{8}$/.test(date)) return null;
  const digits = (time ?? "000000").replace(/:/g, "").padEnd(6, "0");
  if (!/^\d{6}$/.test(digits)) return null;
  const iso = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}T${digits.slice(0, 2)}:${digits.slice(2, 4)}:${digits.slice(4, 6)}${/^[+-]\d{2}:\d{2}$/.test(offset) ? offset : "+00:00"}`;
  const moment = new Date(iso);
  return Number.isNaN(moment.getTime()) ? null : moment;
}

function address(
  party: Pick<
    Party,
    "line1" | "line2" | "city" | "postalCode" | "region" | "countryCode"
  >,
  residential = false,
) {
  return {
    AddressLine: [party.line1, party.line2]
      .filter(Boolean)
      .map((line) => line!.slice(0, 35)),
    City: party.city.slice(0, 30),
    ...(party.region && { StateProvinceCode: party.region }),
    ...(party.postalCode && { PostalCode: party.postalCode }),
    CountryCode: party.countryCode,
    ...(residential && { ResidentialAddressIndicator: "" }),
  };
}

function person(party: Party, residential = false) {
  return {
    Name: (party.company || party.name).slice(0, 35),
    AttentionName: party.name.slice(0, 35),
    Phone: { Number: party.phone.replace(/[^\d+]/g, "").slice(0, 15) },
    ...(party.email && { EMailAddress: party.email }),
    Address: address(party, residential),
  };
}

function measured(input: QuoteInput) {
  return {
    Dimensions: {
      UnitOfMeasurement: { Code: "CM" },
      Length: String(centimetres(input.parcel.lengthMm)),
      Width: String(centimetres(input.parcel.widthMm)),
      Height: String(centimetres(input.parcel.heightMm)),
    },
    PackageWeight: {
      UnitOfMeasurement: { Code: "KGS" },
      Weight: String(kilograms(input.parcel.weightGrams)),
    },
  };
}

const abroad = (input: QuoteInput) =>
  input.origin.countryCode !== input.destination.countryCode;

function failure(json: unknown, status: number): CarrierError {
  const message =
    text(dig(json, "response", "errors", 0, "message")) ??
    text(dig(json, "errors", 0, "message"));
  return new CarrierError(
    `UPS refused (${status})${message ? `: ${message}` : ""}`,
    status === 429,
  );
}

export function upsAdapter(
  keys: UpsKeys,
  mode: ProviderEnvironment,
  fetcher: Fetcher,
): CarrierAdapter {
  const url = base(mode);

  const token = () =>
    cachedToken(`ups:${mode}:${keys.CLIENT_ID}`, async () => {
      const reply = await carrierCall(
        fetcher,
        "UPS",
        `${url}/security/v1/oauth/token`,
        {
          method: "POST",
          headers: {
            Authorization: basicAuth(keys.CLIENT_ID, keys.CLIENT_SECRET),
            "Content-Type": "application/x-www-form-urlencoded",
            "x-merchant-id": keys.ACCOUNT_NUMBER,
          },
          body: "grant_type=client_credentials",
        },
      );
      const value = text(dig(reply.json, "access_token"));
      if (!reply.ok || !value) throw failure(reply.json, reply.status);
      return {
        value,
        seconds: Number(text(dig(reply.json, "expires_in")) ?? 3600),
      };
    });

  const headers = async () => ({
    Authorization: `Bearer ${await token()}`,
    "Content-Type": "application/json",
    Accept: "application/json",
    transId: randomUUID().replace(/-/g, ""),
    transactionSrc: "luxera",
  });

  return {
    code: "ups",
    mode,

    async quote(input) {
      const weight = kilograms(input.parcel.weightGrams);
      const reply = await carrierCall(
        fetcher,
        "UPS",
        `${url}/api/rating/${VERSION}/Shoptimeintransit`,
        {
          method: "POST",
          headers: await headers(),
          signal: AbortSignal.timeout(8_000),
          body: JSON.stringify({
            RateRequest: {
              Request: { RequestOption: "Shoptimeintransit" },
              Shipment: {
                Shipper: {
                  Name: (input.origin.company || input.origin.name).slice(
                    0,
                    35,
                  ),
                  ShipperNumber: keys.ACCOUNT_NUMBER,
                  Address: address(input.origin),
                },
                ShipTo: {
                  Name: (input.destination.name ?? "Customer").slice(0, 35),
                  Address: address(input.destination, true),
                },
                ShipFrom: {
                  Name: (input.origin.company || input.origin.name).slice(
                    0,
                    35,
                  ),
                  Address: address(input.origin),
                },
                PaymentDetails: {
                  ShipmentCharge: [
                    {
                      Type: "01",
                      BillShipper: { AccountNumber: keys.ACCOUNT_NUMBER },
                    },
                  ],
                },
                NumOfPieces: "1",
                Package: { PackagingType: { Code: "02" }, ...measured(input) },
                ShipmentTotalWeight: {
                  UnitOfMeasurement: { Code: "KGS" },
                  Weight: String(weight),
                },
                DeliveryTimeInformation: {
                  PackageBillType: "03",
                  Pickup: { Date: input.shipDate.replace(/-/g, "") },
                },
                ...(abroad(input) && {
                  InvoiceLineTotal: {
                    CurrencyCode: input.currency,
                    MonetaryValue: toDecimal(
                      input.contentsValueMinor,
                      input.currency,
                    ),
                  },
                }),
                ShipmentRatingOptions: { NegotiatedRatesIndicator: "" },
              },
            },
          }),
        },
      );
      if (!reply.ok) throw failure(reply.json, reply.status);
      const quotes: CarrierQuote[] = [];
      for (const rated of many(
        dig(reply.json, "RateResponse", "RatedShipment"),
      )) {
        const service = text(dig(rated, "Service", "Code"));
        // A negotiated (account) rate is what the store really pays; the published rate otherwise.
        const charge =
          dig(rated, "NegotiatedRateCharges", "TotalCharge") ??
          dig(rated, "TotalCharges");
        const currency = asCurrency(dig(charge, "CurrencyCode"));
        if (!service || !currency) continue;
        const amountMinor = toMinor(dig(charge, "MonetaryValue"), currency);
        if (amountMinor === null) continue;
        const arrival = dig(
          rated,
          "TimeInTransit",
          "ServiceSummary",
          "EstimatedArrival",
        );
        const estimate = isoDate(dig(arrival, "Arrival", "Date"));
        const days = Number(
          text(dig(arrival, "BusinessDaysInTransit")) ??
            text(dig(rated, "GuaranteedDelivery", "BusinessDaysInTransit")),
        );
        quotes.push({
          service,
          serviceName: upsServices[service] ?? null,
          amountMinor,
          currency,
          estimateFrom: estimate,
          estimateTo: estimate,
          transitDays: Number.isInteger(days) && days >= 0 ? days : null,
        });
      }
      return quotes;
    },

    async createShipment(input): Promise<CreatedShipment> {
      const international = abroad(input);
      const store =
        input.direction === "return" ? input.receiver : input.shipper;
      const charges = [
        { Type: "01", BillShipper: { AccountNumber: keys.ACCOUNT_NUMBER } },
        ...(international &&
        input.incoterm === "DDP" &&
        input.direction === "outbound"
          ? [
              {
                Type: "02",
                BillShipper: { AccountNumber: keys.ACCOUNT_NUMBER },
              },
            ]
          : []),
      ];
      const reply = await carrierCall(
        fetcher,
        "UPS",
        `${url}/api/shipments/${VERSION}/ship`,
        {
          method: "POST",
          headers: await headers(),
          body: JSON.stringify({
            ShipmentRequest: {
              Request: { RequestOption: "nonvalidate" },
              Shipment: {
                Description: "Jewellery",
                // The store's account is always the shipper of record and pays, returns included.
                Shipper: {
                  ...person(store),
                  ShipperNumber: keys.ACCOUNT_NUMBER,
                },
                ShipTo: person(input.receiver, input.direction === "outbound"),
                ShipFrom: person(input.shipper),
                PaymentInformation: {
                  ShipmentCharge: charges.length === 1 ? charges[0] : charges,
                },
                ...(input.direction === "return" && {
                  ReturnService: { Code: "9" },
                }),
                Service: { Code: input.service },
                ReferenceNumber: { Value: input.reference },
                Package: {
                  Packaging: { Code: "02" },
                  ...measured(input),
                },
                ...(international && {
                  ShipmentServiceOptions: {
                    InternationalForms: {
                      FormType: "01",
                      InvoiceNumber: input.reference,
                      InvoiceDate: input.shipDate.replace(/-/g, ""),
                      ReasonForExport:
                        input.direction === "return" ? "RETURN" : "SALE",
                      CurrencyCode: input.currency,
                      Contacts: { SoldTo: person(input.receiver) },
                      Product: input.commodities.map((item) => ({
                        Description: [item.description.slice(0, 35)],
                        Unit: {
                          Number: String(item.quantity),
                          Value: toDecimal(item.unitValueMinor, input.currency),
                          UnitOfMeasurement: { Code: "PCS" },
                        },
                        CommodityCode: item.hsCode ?? "",
                        OriginCountryCode: item.originCountry ?? "",
                      })),
                    },
                  },
                }),
              },
              LabelSpecification: { LabelImageFormat: { Code: "GIF" } },
            },
          }),
        },
      );
      if (!reply.ok) throw failure(reply.json, reply.status);
      const results = dig(reply.json, "ShipmentResponse", "ShipmentResults");
      const packageResult = many(dig(results, "PackageResults"))[0];
      const trackingNumber = text(dig(packageResult, "TrackingNumber"));
      const shipmentId = text(dig(results, "ShipmentIdentificationNumber"));
      const label = text(dig(packageResult, "ShippingLabel", "GraphicImage"));
      if (!trackingNumber || !shipmentId || !label)
        throw new CarrierError("UPS gave no tracking number or label", false);
      const documents: CreatedShipment["documents"] = [
        {
          kind: "label",
          contentType: "image/gif",
          data: Buffer.from(label, "base64"),
        },
      ];
      const invoice = text(dig(results, "Form", "Image", "GraphicImage"));
      if (invoice)
        documents.push({
          kind: "customs_invoice",
          contentType: "application/pdf",
          data: Buffer.from(invoice, "base64"),
        });
      return {
        trackingNumber,
        carrierShipmentId: shipmentId,
        documents,
        estimateFrom: null,
        estimateTo: null,
      };
    },

    async cancelShipment(shipment) {
      const id = shipment.carrierShipmentId ?? shipment.trackingNumber;
      const reply = await carrierCall(
        fetcher,
        "UPS",
        `${url}/api/shipments/${VERSION}/void/cancel/${encodeURIComponent(id)}`,
        { method: "DELETE", headers: await headers() },
      );
      const code = text(
        dig(
          reply.json,
          "VoidShipmentResponse",
          "SummaryResult",
          "Status",
          "Code",
        ),
      );
      if (!reply.ok || code !== "1") throw failure(reply.json, reply.status);
    },

    async track(trackingNumber) {
      const reply = await carrierCall(
        fetcher,
        "UPS",
        `${url}/api/track/v1/details/${encodeURIComponent(trackingNumber)}?locale=en_US&returnSignature=false`,
        { method: "GET", headers: await headers() },
      );
      if (reply.status === 404)
        return {
          found: false,
          events: [],
          estimateFrom: null,
          estimateTo: null,
        };
      if (!reply.ok) throw failure(reply.json, reply.status);
      const shipment = dig(reply.json, "trackResponse", "shipment", 0);
      const item = dig(shipment, "package", 0);
      if (!item)
        return {
          found: false,
          events: [],
          estimateFrom: null,
          estimateTo: null,
        };
      const events: TrackingEvent[] = [];
      for (const activity of many(dig(item, "activity"))) {
        const type = text(dig(activity, "status", "type")) ?? "";
        const description =
          text(dig(activity, "status", "description"))?.trim() ?? "";
        const status = upsStatus(type, description);
        if (!status) continue;
        const occurredAt =
          upsMoment(
            text(dig(activity, "gmtDate")),
            text(dig(activity, "gmtTime")),
          ) ??
          upsMoment(text(dig(activity, "date")), text(dig(activity, "time")));
        if (!occurredAt) continue;
        const city = text(dig(activity, "location", "address", "city"));
        const country = text(
          dig(activity, "location", "address", "countryCode"),
        );
        events.push({
          status,
          code: text(dig(activity, "status", "code")) ?? type,
          description: description || type,
          location: [city, country].filter(Boolean).join(", ") || null,
          occurredAt,
        });
      }
      const scheduled = many(dig(item, "deliveryDate")).find((entry) =>
        ["SDD", "RDD"].includes(text(dig(entry, "type")) ?? ""),
      );
      const estimate = isoDate(dig(scheduled, "date"));
      return {
        found: true,
        events,
        estimateFrom: estimate,
        estimateTo: estimate,
      };
    },

    async subscribe(trackingNumber, countryCode) {
      if (keys.TRACK_ALERT !== "true") return;
      const reply = await carrierCall(
        fetcher,
        "UPS",
        `${url}/api/track/v2/subscription/standard/package`,
        {
          method: "POST",
          headers: await headers(),
          body: JSON.stringify({
            locale: "en_US",
            countryCode,
            trackingNumberList: [trackingNumber],
          }),
        },
      );
      if (!reply.ok) throw failure(reply.json, reply.status);
    },

    /**
     * Track Alert pushes carry no signature this store can check, so a push only names a tracking
     * number; the engine then asks UPS's tracking API itself. A forged push can change nothing.
     */
    parseWebhook({ rawBody }) {
      let body: unknown;
      try {
        body = JSON.parse(rawBody);
      } catch {
        return { ok: false, status: 400, reason: "not json" };
      }
      const trackingNumber = text(dig(body, "trackingNumber"));
      if (!trackingNumber || !/^[A-Z0-9]{8,35}$/i.test(trackingNumber))
        return { ok: false, status: 400, reason: "no tracking number" };
      return {
        ok: true,
        eventId: createHash("sha256").update(rawBody).digest("hex"),
        trackingNumbers: [trackingNumber],
        type: text(dig(body, "activityStatus", "type")) ?? "push",
      };
    },
  };
}
