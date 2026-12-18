import { randomUUID } from "node:crypto";
import type { ProviderEnvironment } from "@/db/schema/_shared";
import { toDecimal, toMinor } from "@/lib/payments/http";
import type { ShipmentStatus } from "../capabilities";
import {
  asCurrency,
  basicAuth,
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
  type Commodity,
  type CreatedShipment,
  type Party,
  type QuoteInput,
  type TrackingEvent,
} from "../types";

/*
 * DHL Express through the MyDHL API (REST). Rates: POST /rates. Labels: POST /shipments (PDF label
 * and, abroad, the commercial invoice). Tracking: GET /shipments/{number}/tracking. MyDHL has no call
 * to void a shipment; DHL bills only what it picks up. Basic authentication with the API key and
 * secret; the account number pays.
 */

export type DhlKeys = {
  API_KEY: string;
  API_SECRET: string;
  ACCOUNT_NUMBER: string;
};

/** Checkout waits at most this long for a price. */
const QUOTE_TIMEOUT = 8_000;

const base = (mode: ProviderEnvironment) =>
  mode === "live"
    ? "https://express.api.dhl.com/mydhlapi"
    : "https://express.api.dhl.com/mydhlapi/test";

/** DHL's checkpoint codes → our status. Unknown codes count as moving. */
export function dhlStatus(code: string): ShipmentStatus | null {
  switch (code) {
    case "OK":
    case "DD":
      return "delivered";
    case "WC":
      return "out_for_delivery";
    case "RT":
      return "returned_to_sender";
    case "OH":
    case "MS":
    case "NH":
    case "CM":
    case "BA":
    case "RD":
    case "SS":
    case "HP":
    case "MD":
    case "CA":
      return "exception";
    case "SA":
    case "LC":
      // Shipment data received / label created: not yet with DHL.
      return null;
    default:
      return "in_transit";
  }
}

/** "2026-12-14" → "2026-12-14T10:00:00GMT+00:00", the form MyDHL asks for. */
export function dhlPlannedTime(shipDate: string): string {
  return `${shipDate}T10:00:00GMT+00:00`;
}

function address(
  party: Pick<
    Party,
    "line1" | "line2" | "city" | "postalCode" | "region" | "countryCode"
  >,
) {
  return {
    postalCode: party.postalCode ?? "",
    cityName: party.city,
    countryCode: party.countryCode,
    ...(party.region && { provinceCode: party.region }),
    addressLine1: party.line1,
    ...(party.line2 && { addressLine2: party.line2 }),
  };
}

function contact(party: Party) {
  return {
    fullName: party.name,
    // MyDHL asks for a company name; a private person's own name stands in for it.
    companyName: party.company || party.name,
    phone: party.phone,
    ...(party.email && { email: party.email }),
  };
}

function packages(input: QuoteInput) {
  return [
    {
      weight: kilograms(input.parcel.weightGrams),
      dimensions: {
        length: centimetres(input.parcel.lengthMm),
        width: centimetres(input.parcel.widthMm),
        height: centimetres(input.parcel.heightMm),
      },
    },
  ];
}

const declarable = (input: QuoteInput) =>
  input.origin.countryCode !== input.destination.countryCode;

function lineItems(commodities: Commodity[], input: QuoteInput) {
  return commodities.map((item, index) => ({
    number: index + 1,
    description: item.description.slice(0, 70),
    price: Number(toDecimal(item.unitValueMinor, input.currency)),
    quantity: { value: item.quantity, unitOfMeasurement: "PCS" },
    commodityCodes: [{ typeCode: "outbound", value: item.hsCode ?? "" }],
    exportReasonType: "permanent",
    manufacturerCountry: item.originCountry ?? "",
    weight: {
      netValue: kilograms(item.weightGrams * item.quantity, 0.001),
      grossValue: kilograms(item.weightGrams * item.quantity, 0.001),
    },
  }));
}

function failure(json: unknown, status: number): CarrierError {
  const detail = text(dig(json, "detail")) ?? text(dig(json, "title"));
  return new CarrierError(
    `DHL Express refused (${status})${detail ? `: ${detail}` : ""}`,
    status === 429,
  );
}

export function dhlExpressAdapter(
  keys: DhlKeys,
  mode: ProviderEnvironment,
  fetcher: Fetcher,
): CarrierAdapter {
  const url = base(mode);
  const headers = () => ({
    Authorization: basicAuth(keys.API_KEY, keys.API_SECRET),
    "Content-Type": "application/json",
    Accept: "application/json",
    "Message-Reference": randomUUID(),
  });

  return {
    code: "dhl_express",
    mode,

    async quote(input) {
      const reply = await carrierCall(fetcher, "DHL Express", `${url}/rates`, {
        method: "POST",
        headers: headers(),
        signal: AbortSignal.timeout(QUOTE_TIMEOUT),
        body: JSON.stringify({
          customerDetails: {
            shipperDetails: address(input.origin),
            receiverDetails: address(input.destination),
          },
          accounts: [{ typeCode: "shipper", number: keys.ACCOUNT_NUMBER }],
          plannedShippingDateAndTime: dhlPlannedTime(input.shipDate),
          unitOfMeasurement: "metric",
          isCustomsDeclarable: declarable(input),
          ...(declarable(input) && {
            monetaryAmount: [
              {
                typeCode: "declaredValue",
                value: Number(
                  toDecimal(input.contentsValueMinor, input.currency),
                ),
                currency: input.currency,
              },
            ],
          }),
          packages: packages(input),
        }),
      });
      if (!reply.ok) throw failure(reply.json, reply.status);
      const products = dig(reply.json, "products");
      if (!Array.isArray(products)) return [];
      const quotes: CarrierQuote[] = [];
      for (const product of products) {
        const service = text(dig(product, "productCode"));
        const prices = dig(product, "totalPrice");
        if (!service || !Array.isArray(prices)) continue;
        // BILLC: what the store's account is billed, in its billing currency.
        const billed = prices.find(
          (price) => text(dig(price, "currencyType")) === "BILLC",
        );
        const currency = asCurrency(dig(billed, "priceCurrency"));
        if (!currency) continue;
        const amountMinor = toMinor(dig(billed, "price"), currency);
        if (amountMinor === null) continue;
        const estimate = isoDate(
          dig(product, "deliveryCapabilities", "estimatedDeliveryDateAndTime"),
        );
        const days = Number(
          text(dig(product, "deliveryCapabilities", "totalTransitDays")),
        );
        quotes.push({
          service,
          serviceName: text(dig(product, "productName")) ?? null,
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
      if (input.direction === "return")
        throw new CarrierError(
          "DHL Express returns are booked in MyDHL, not from the store",
          false,
        );
      const abroad = declarable(input);
      const reply = await carrierCall(
        fetcher,
        "DHL Express",
        `${url}/shipments`,
        {
          method: "POST",
          headers: headers(),
          body: JSON.stringify({
            plannedShippingDateAndTime: dhlPlannedTime(input.shipDate),
            pickup: { isRequested: false },
            productCode: input.service,
            accounts: [{ typeCode: "shipper", number: keys.ACCOUNT_NUMBER }],
            outputImageProperties: {
              encodingFormat: "pdf",
              imageOptions: [
                { typeCode: "label", templateName: "ECOM26_84_001" },
                ...(abroad
                  ? [
                      {
                        typeCode: "invoice",
                        isRequested: true,
                        invoiceType: "commercial",
                      },
                    ]
                  : []),
              ],
            },
            customerReferences: [{ value: input.reference, typeCode: "CU" }],
            customerDetails: {
              shipperDetails: {
                postalAddress: address(input.shipper),
                contactInformation: contact(input.shipper),
              },
              receiverDetails: {
                postalAddress: address(input.receiver),
                contactInformation: contact(input.receiver),
                typeCode: "private",
              },
            },
            ...(input.incoterm === "DDP" &&
              abroad && { valueAddedServices: [{ serviceCode: "DD" }] }),
            content: {
              packages: packages(input).map((parcel) => ({
                ...parcel,
                customerReferences: [
                  { value: input.reference, typeCode: "CU" },
                ],
              })),
              isCustomsDeclarable: abroad,
              ...(abroad && {
                declaredValue: Number(
                  toDecimal(input.contentsValueMinor, input.currency),
                ),
                declaredValueCurrency: input.currency,
                exportDeclaration: {
                  lineItems: lineItems(input.commodities, input),
                  invoice: { number: input.reference, date: input.shipDate },
                },
              }),
              description: "Jewellery",
              incoterm: input.incoterm,
              unitOfMeasurement: "metric",
            },
          }),
        },
      );
      if (!reply.ok) throw failure(reply.json, reply.status);
      const trackingNumber = text(dig(reply.json, "shipmentTrackingNumber"));
      if (!trackingNumber)
        throw new CarrierError("DHL Express gave no tracking number", false);
      const documents: CreatedShipment["documents"] = [];
      const given = dig(reply.json, "documents");
      for (const document of Array.isArray(given) ? given : []) {
        const content = text(dig(document, "content"));
        const format = text(dig(document, "imageFormat"))?.toUpperCase();
        const type = text(dig(document, "typeCode"));
        if (!content || format !== "PDF") continue;
        if (type === "label" || type === "invoice")
          documents.push({
            kind: type === "label" ? "label" : "customs_invoice",
            contentType: "application/pdf",
            data: Buffer.from(content, "base64"),
          });
      }
      if (!documents.some((document) => document.kind === "label"))
        throw new CarrierError("DHL Express gave no label", false);
      const estimate = isoDate(
        dig(reply.json, "estimatedDeliveryDate", "estimatedDeliveryDate"),
      );
      return {
        trackingNumber,
        carrierShipmentId: trackingNumber,
        documents,
        estimateFrom: estimate,
        estimateTo: estimate,
      };
    },

    async track(trackingNumber) {
      const reply = await carrierCall(
        fetcher,
        "DHL Express",
        `${url}/shipments/${encodeURIComponent(trackingNumber)}/tracking?trackingView=all-checkpoints&levelOfDetail=all`,
        { method: "GET", headers: headers() },
      );
      if (reply.status === 404)
        return {
          found: false,
          events: [],
          estimateFrom: null,
          estimateTo: null,
        };
      if (!reply.ok) throw failure(reply.json, reply.status);
      const shipment = dig(reply.json, "shipments", 0);
      if (!shipment)
        return {
          found: false,
          events: [],
          estimateFrom: null,
          estimateTo: null,
        };
      const events: TrackingEvent[] = [];
      const given = dig(shipment, "events");
      for (const event of Array.isArray(given) ? given : []) {
        const code = text(dig(event, "typeCode")) ?? "";
        const status = dhlStatus(code);
        const date = text(dig(event, "date"));
        const time = text(dig(event, "time")) ?? "00:00:00";
        const offset = text(dig(event, "GMTOffset")) ?? "+00:00";
        if (!status || !date) continue;
        const occurredAt = new Date(`${date}T${time}${offset}`);
        if (Number.isNaN(occurredAt.getTime())) continue;
        events.push({
          status,
          code,
          description: text(dig(event, "description")) ?? code,
          location: text(dig(event, "serviceArea", 0, "description")) ?? null,
          occurredAt,
        });
      }
      const estimate = isoDate(dig(shipment, "estimatedDeliveryDate"));
      return {
        found: true,
        events,
        estimateFrom: estimate,
        estimateTo: estimate,
      };
    },
  };
}
