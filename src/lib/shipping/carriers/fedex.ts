import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { ProviderEnvironment } from "@/db/schema/_shared";
import type { CurrencyCode } from "@/lib/money/currencies";
import { toDecimal, toMinor } from "@/lib/payments/http";
import type { ShipmentStatus } from "../capabilities";
import {
  cachedToken,
  carrierCall,
  centimetres,
  dig,
  isoDate,
  kilograms,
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
 * FedEx through its REST APIs (OAuth client credentials). Rates: /rate/v1/rates/quotes. Labels:
 * /ship/v1/shipments (PDF label; the commercial invoice abroad). Void: /ship/v1/shipments/cancel.
 * Tracking: /track/v1/trackingnumbers. Pushes: a FedEx Tracking Webhook project signs each message
 * with HMAC-SHA256 of the body under the project's security token (FEDEX_*_WEBHOOK_TOKEN).
 */

export type FedexKeys = {
  API_KEY: string;
  SECRET_KEY: string;
  ACCOUNT_NUMBER: string;
  WEBHOOK_TOKEN?: string;
};

const base = (mode: ProviderEnvironment) =>
  mode === "live" ? "https://apis.fedex.com" : "https://apis-sandbox.fedex.com";

/** FedEx spells some currencies its own way (pound sterling is "UKL"). */
const fedexCurrencyCodes: Partial<Record<CurrencyCode, string>> = {
  GBP: "UKL",
};
export const fedexCurrency = (currency: CurrencyCode) =>
  fedexCurrencyCodes[currency] ?? currency;
function fromFedexCurrency(value: unknown): CurrencyCode | null {
  const code = text(value)?.toUpperCase();
  if (!code) return null;
  if (code === "UKL") return "GBP";
  return (
    (["ILS", "EUR", "GBP", "USD"] as const).find((c) => c === code) ?? null
  );
}

/** FedEx derived status codes → ours. "OC" (label created, not yet with FedEx) is left out. */
export function fedexStatus(code: string): ShipmentStatus | null {
  switch (code) {
    case "DL":
      return "delivered";
    case "OD":
      return "out_for_delivery";
    case "DE":
    case "SE":
    case "CD":
    case "DY":
      return "exception";
    case "RS":
    case "RP":
      return "returned_to_sender";
    case "CA":
      return "cancelled";
    case "OC":
      return null;
    default:
      return "in_transit";
  }
}

function address(
  party: Pick<
    Party,
    "line1" | "line2" | "city" | "postalCode" | "region" | "countryCode"
  >,
  residential = false,
) {
  return {
    streetLines: [party.line1, party.line2].filter(Boolean),
    city: party.city,
    ...(party.region && { stateOrProvinceCode: party.region }),
    ...(party.postalCode && { postalCode: party.postalCode }),
    countryCode: party.countryCode,
    ...(residential && { residential: true }),
  };
}

function contact(party: Party) {
  return {
    personName: party.name,
    phoneNumber: party.phone.replace(/[^\d]/g, ""),
    ...(party.company && { companyName: party.company }),
    ...(party.email && { emailAddress: party.email }),
  };
}

function packageItem(input: QuoteInput, reference?: string) {
  return {
    weight: { units: "KG", value: kilograms(input.parcel.weightGrams) },
    dimensions: {
      length: centimetres(input.parcel.lengthMm),
      width: centimetres(input.parcel.widthMm),
      height: centimetres(input.parcel.heightMm),
      units: "CM",
    },
    ...(reference && {
      customerReferences: [
        { customerReferenceType: "CUSTOMER_REFERENCE", value: reference },
      ],
    }),
  };
}

const abroad = (input: QuoteInput) =>
  input.origin.countryCode !== input.destination.countryCode;

function customs(input: QuoteInput, dutiesBy: "SENDER" | "RECIPIENT") {
  const money = (minor: number) => ({
    amount: Number(toDecimal(minor, input.currency)),
    currency: fedexCurrency(input.currency),
  });
  return {
    dutiesPayment: { paymentType: dutiesBy },
    isDocumentOnly: false,
    commodities: input.commodities.map((item) => ({
      description: item.description.slice(0, 450),
      quantity: item.quantity,
      quantityUnits: "PCS",
      unitPrice: money(item.unitValueMinor),
      customsValue: money(item.unitValueMinor * item.quantity),
      weight: {
        units: "KG",
        value: kilograms(item.weightGrams * item.quantity, 0.001),
      },
      ...(item.originCountry && { countryOfManufacture: item.originCountry }),
      ...(item.hsCode && { harmonizedCode: item.hsCode }),
    })),
  };
}

function failure(json: unknown, status: number): CarrierError {
  const message = text(dig(json, "errors", 0, "message"));
  return new CarrierError(
    `FedEx refused (${status})${message ? `: ${message}` : ""}`,
    status === 429,
  );
}

/** Every "trackingNumber" string anywhere in a pushed message (at most 30). */
export function trackingNumbersIn(
  value: unknown,
  depth = 0,
  found = new Set<string>(),
): string[] {
  if (
    depth > 8 ||
    found.size >= 30 ||
    value === null ||
    typeof value !== "object"
  )
    return [...found];
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    if (
      key === "trackingNumber" &&
      typeof inner === "string" &&
      /^[A-Z0-9]{8,35}$/i.test(inner)
    )
      found.add(inner);
    else trackingNumbersIn(inner, depth + 1, found);
  }
  return [...found];
}

/** Checks a FedEx push: HMAC-SHA256 of the raw body under the security token, sent base64 or hex. */
export function fedexSignatureValid(
  rawBody: string,
  header: string | null,
  token: string,
): boolean {
  if (!header) return false;
  const mac = createHmac("sha256", token).update(rawBody, "utf8").digest();
  const given = header.trim();
  for (const expected of [
    Buffer.from(mac.toString("base64")),
    Buffer.from(mac.toString("hex")),
  ]) {
    const candidate = Buffer.from(given);
    if (
      candidate.length === expected.length &&
      timingSafeEqual(candidate, expected)
    )
      return true;
  }
  return false;
}

export function fedexAdapter(
  keys: FedexKeys,
  mode: ProviderEnvironment,
  fetcher: Fetcher,
): CarrierAdapter {
  const url = base(mode);

  const token = () =>
    cachedToken(`fedex:${mode}:${keys.API_KEY}`, async () => {
      const reply = await carrierCall(fetcher, "FedEx", `${url}/oauth/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "client_credentials",
          client_id: keys.API_KEY,
          client_secret: keys.SECRET_KEY,
        }).toString(),
      });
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
    "X-locale": "en_US",
  });

  return {
    code: "fedex",
    mode,

    async quote(input) {
      const reply = await carrierCall(
        fetcher,
        "FedEx",
        `${url}/rate/v1/rates/quotes`,
        {
          method: "POST",
          headers: await headers(),
          signal: AbortSignal.timeout(8_000),
          body: JSON.stringify({
            accountNumber: { value: keys.ACCOUNT_NUMBER },
            rateRequestControlParameters: { returnTransitTimes: true },
            requestedShipment: {
              shipper: { address: address(input.origin) },
              recipient: { address: address(input.destination, true) },
              shipDateStamp: input.shipDate,
              pickupType: "DROPOFF_AT_FEDEX_LOCATION",
              rateRequestType: ["ACCOUNT", "LIST"],
              packagingType: "YOUR_PACKAGING",
              requestedPackageLineItems: [packageItem(input)],
              ...(abroad(input) && {
                customsClearanceDetail: customs(
                  input,
                  input.incoterm === "DDP" ? "SENDER" : "RECIPIENT",
                ),
              }),
            },
          }),
        },
      );
      if (!reply.ok) throw failure(reply.json, reply.status);
      const details = dig(reply.json, "output", "rateReplyDetails");
      const quotes: CarrierQuote[] = [];
      for (const detail of Array.isArray(details) ? details : []) {
        const service = text(dig(detail, "serviceType"));
        const rated = dig(detail, "ratedShipmentDetails");
        if (!service || !Array.isArray(rated)) continue;
        // The account rate is what the store really pays; the list rate otherwise.
        const chosen =
          rated.find((rate) => text(dig(rate, "rateType")) === "ACCOUNT") ??
          rated[0];
        const currency = fromFedexCurrency(
          dig(chosen, "currency") ??
            dig(chosen, "shipmentRateDetail", "currency"),
        );
        if (!currency) continue;
        const amountMinor = toMinor(dig(chosen, "totalNetCharge"), currency);
        if (amountMinor === null) continue;
        const estimate =
          isoDate(dig(detail, "commit", "dateDetail", "dayFormat")) ??
          isoDate(dig(detail, "operationalDetail", "deliveryDate"));
        quotes.push({
          service,
          serviceName: text(dig(detail, "serviceName")) ?? null,
          amountMinor,
          currency,
          estimateFrom: estimate,
          estimateTo: estimate,
          transitDays: null,
        });
      }
      return quotes;
    },

    async createShipment(input): Promise<CreatedShipment> {
      const international = abroad(input);
      const returning = input.direction === "return";
      const reply = await carrierCall(
        fetcher,
        "FedEx",
        `${url}/ship/v1/shipments`,
        {
          method: "POST",
          headers: await headers(),
          body: JSON.stringify({
            labelResponseOptions: "LABEL",
            accountNumber: { value: keys.ACCOUNT_NUMBER },
            requestedShipment: {
              shipper: {
                contact: contact(input.shipper),
                address: address(input.shipper),
              },
              recipients: [
                {
                  contact: contact(input.receiver),
                  address: address(input.receiver, !returning),
                },
              ],
              shipDatestamp: input.shipDate,
              serviceType: input.service,
              packagingType: "YOUR_PACKAGING",
              pickupType: "DROPOFF_AT_FEDEX_LOCATION",
              shippingChargesPayment: returning
                ? {
                    paymentType: "RECIPIENT",
                    payor: {
                      responsibleParty: {
                        accountNumber: { value: keys.ACCOUNT_NUMBER },
                      },
                    },
                  }
                : { paymentType: "SENDER" },
              ...(returning && {
                returnShipmentDetail: { returnType: "PRINT_RETURN_LABEL" },
              }),
              labelSpecification: {
                imageType: "PDF",
                labelStockType: "PAPER_85X11_TOP_HALF_LABEL",
              },
              ...(international && {
                customsClearanceDetail: customs(
                  input,
                  !returning && input.incoterm === "DDP"
                    ? "SENDER"
                    : "RECIPIENT",
                ),
                shippingDocumentSpecification: {
                  shippingDocumentTypes: ["COMMERCIAL_INVOICE"],
                  commercialInvoiceDetail: {
                    documentFormat: {
                      docType: "PDF",
                      stockType: "PAPER_LETTER",
                    },
                  },
                },
              }),
              requestedPackageLineItems: [packageItem(input, input.reference)],
            },
          }),
        },
      );
      if (!reply.ok) throw failure(reply.json, reply.status);
      const shipment = dig(reply.json, "output", "transactionShipments", 0);
      const piece = dig(shipment, "pieceResponses", 0);
      const trackingNumber =
        text(dig(piece, "trackingNumber")) ??
        text(dig(shipment, "masterTrackingNumber"));
      if (!trackingNumber)
        throw new CarrierError("FedEx gave no tracking number", false);
      const documents: CreatedShipment["documents"] = [];
      const pieceDocuments = dig(piece, "packageDocuments");
      for (const document of Array.isArray(pieceDocuments)
        ? pieceDocuments
        : []) {
        const content = text(dig(document, "encodedLabel"));
        if (content && text(dig(document, "contentType")) === "LABEL")
          documents.push({
            kind: "label",
            contentType: "application/pdf",
            data: Buffer.from(content, "base64"),
          });
      }
      const shipmentDocuments = dig(shipment, "shipmentDocuments");
      for (const document of Array.isArray(shipmentDocuments)
        ? shipmentDocuments
        : []) {
        const content = text(dig(document, "encodedLabel"));
        if (
          content &&
          text(dig(document, "contentType")) === "COMMERCIAL_INVOICE"
        )
          documents.push({
            kind: "customs_invoice",
            contentType: "application/pdf",
            data: Buffer.from(content, "base64"),
          });
      }
      if (!documents.some((document) => document.kind === "label"))
        throw new CarrierError("FedEx gave no label", false);
      return {
        trackingNumber,
        carrierShipmentId:
          text(dig(shipment, "masterTrackingNumber")) ?? trackingNumber,
        documents,
        estimateFrom: null,
        estimateTo: null,
      };
    },

    async cancelShipment(shipment) {
      const reply = await carrierCall(
        fetcher,
        "FedEx",
        `${url}/ship/v1/shipments/cancel`,
        {
          method: "PUT",
          headers: await headers(),
          body: JSON.stringify({
            accountNumber: { value: keys.ACCOUNT_NUMBER },
            trackingNumber: shipment.trackingNumber,
            senderCountryCode: shipment.originCountry,
            deletionControl: "DELETE_ALL_PACKAGES",
            emailShipment: false,
          }),
        },
      );
      if (!reply.ok || dig(reply.json, "output", "cancelledShipment") !== true)
        throw failure(reply.json, reply.status);
    },

    async track(trackingNumber) {
      const reply = await carrierCall(
        fetcher,
        "FedEx",
        `${url}/track/v1/trackingnumbers`,
        {
          method: "POST",
          headers: await headers(),
          body: JSON.stringify({
            includeDetailedScans: true,
            trackingInfo: [{ trackingNumberInfo: { trackingNumber } }],
          }),
        },
      );
      if (!reply.ok) throw failure(reply.json, reply.status);
      const result = dig(
        reply.json,
        "output",
        "completeTrackResults",
        0,
        "trackResults",
        0,
      );
      const error = text(dig(result, "error", "code"));
      if (!result || (error && /NOTFOUND/i.test(error)))
        return {
          found: false,
          events: [],
          estimateFrom: null,
          estimateTo: null,
        };
      const events: TrackingEvent[] = [];
      const scans = dig(result, "scanEvents");
      for (const scan of Array.isArray(scans) ? scans : []) {
        const code =
          text(dig(scan, "derivedStatusCode")) ??
          text(dig(scan, "eventType")) ??
          "";
        const status = fedexStatus(code);
        const occurredAt = new Date(text(dig(scan, "date")) ?? "");
        if (!status || Number.isNaN(occurredAt.getTime())) continue;
        const city = text(dig(scan, "scanLocation", "city"));
        const country = text(dig(scan, "scanLocation", "countryCode"));
        events.push({
          status,
          code: text(dig(scan, "eventType")) ?? code,
          description: text(dig(scan, "eventDescription")) ?? code,
          location: [city, country].filter(Boolean).join(", ") || null,
          occurredAt,
        });
      }
      const window = dig(result, "estimatedDeliveryTimeWindow", "window");
      const dated = dig(result, "dateAndTimes");
      const estimated = Array.isArray(dated)
        ? dated.find(
            (entry) => text(dig(entry, "type")) === "ESTIMATED_DELIVERY",
          )
        : undefined;
      const from =
        isoDate(dig(window, "begins")) ?? isoDate(dig(estimated, "dateTime"));
      const to = isoDate(dig(window, "ends")) ?? from;
      return { found: true, events, estimateFrom: from, estimateTo: to };
    },

    parseWebhook({ headers, rawBody }) {
      if (!keys.WEBHOOK_TOKEN)
        return { ok: false, status: 404, reason: "not configured" };
      const signature =
        headers.get("fdx-signature") ?? headers.get("x-fedex-signature");
      if (!fedexSignatureValid(rawBody, signature, keys.WEBHOOK_TOKEN))
        return { ok: false, status: 401, reason: "bad signature" };
      let body: unknown;
      try {
        body = JSON.parse(rawBody);
      } catch {
        return { ok: false, status: 400, reason: "not json" };
      }
      const trackingNumbers = trackingNumbersIn(body);
      if (trackingNumbers.length === 0)
        return { ok: false, status: 200, reason: "no tracking number" };
      return {
        ok: true,
        eventId: createHash("sha256").update(rawBody).digest("hex"),
        trackingNumbers,
        type: "tracking",
      };
    },
  };
}
