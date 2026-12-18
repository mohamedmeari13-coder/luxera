import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  dhlExpressAdapter,
  dhlPlannedTime,
  dhlStatus,
} from "@/lib/shipping/carriers/dhl-express";
import {
  fedexAdapter,
  fedexCurrency,
  fedexSignatureValid,
  fedexStatus,
  trackingNumbersIn,
} from "@/lib/shipping/carriers/fedex";
import { upsAdapter, upsMoment, upsStatus } from "@/lib/shipping/carriers/ups";
import { forgetCarrierTokens, type Fetcher } from "@/lib/shipping/http";
import { readCarrierKeys } from "@/lib/shipping/keys";
import type { QuoteInput, ShipmentInput } from "@/lib/shipping/types";

/*
 * Each carrier adapter against a recorded network: what it sends must follow the carrier's published
 * API, and what it reads back must come from the carrier's documented answer. No carrier is called.
 */

type Sent = { url: string; init: RequestInit };

function network(
  answers: Array<[match: string, status: number, body: unknown]>,
) {
  const sent: Sent[] = [];
  const fetcher: Fetcher = async (url, init) => {
    sent.push({ url, init });
    const answer = answers.find(([match]) => url.includes(match));
    if (!answer) return new Response("not found", { status: 404 });
    return new Response(JSON.stringify(answer[2]), {
      status: answer[1],
      headers: { "Content-Type": "application/json" },
    });
  };
  const body = (index: number) => JSON.parse(String(sent[index]!.init.body));
  return { fetcher, sent, body };
}

const header = (sent: Sent, name: string) =>
  new Headers(sent.init.headers).get(name);

const store = {
  name: "LUXÉRA",
  company: "LUXÉRA Ltd",
  phone: "+97231234567",
  email: "ship@luxera.test",
  line1: "Dizengoff 100",
  city: "Tel Aviv",
  postalCode: "6433222",
  countryCode: "IL",
};
const customer = {
  name: "Anna Schmidt",
  phone: "+4930123456",
  email: "anna@example.com",
  line1: "Unter den Linden 5",
  city: "Berlin",
  postalCode: "10117",
  countryCode: "DE",
};

const quoteInput: QuoteInput = {
  origin: store,
  destination: customer,
  parcel: { weightGrams: 412, lengthMm: 205, widthMm: 150, heightMm: 80 },
  contentsValueMinor: 49000,
  currency: "EUR",
  commodities: [
    {
      sku: "LX-RG-001-GOLDVE-52",
      description: "Solitaire ring",
      quantity: 1,
      unitValueMinor: 49000,
      weightGrams: 6,
      hsCode: "711319",
      originCountry: "IL",
    },
  ],
  shipDate: "2026-12-14",
  incoterm: "DAP",
};

const outbound: ShipmentInput = {
  ...quoteInput,
  reference: "LX-ABC234",
  service: "P",
  shipper: store,
  receiver: customer,
  direction: "outbound",
};

const pdf = Buffer.from("%PDF-1.4 label").toString("base64");

beforeEach(() => forgetCarrierTokens());

describe("DHL Express (MyDHL API)", () => {
  const keys = {
    API_KEY: "dhl-key",
    API_SECRET: "dhl-secret",
    ACCOUNT_NUMBER: "123456789",
  };

  it("asks for rates with the account, the parcel in kg and cm, and the declared value", async () => {
    const net = network([
      [
        "/rates",
        200,
        {
          products: [
            {
              productName: "EXPRESS WORLDWIDE",
              productCode: "P",
              totalPrice: [
                { currencyType: "BILLC", priceCurrency: "ILS", price: 312.4 },
                { currencyType: "PULCL", priceCurrency: "ILS", price: 312.4 },
              ],
              deliveryCapabilities: {
                estimatedDeliveryDateAndTime: "2026-12-16T23:59:00",
                totalTransitDays: "2",
              },
            },
            { productName: "NO PRICE", productCode: "Y", totalPrice: [] },
          ],
        },
      ],
    ]);
    const quotes = await dhlExpressAdapter(keys, "test", net.fetcher).quote(
      quoteInput,
    );
    expect(net.sent[0]!.url).toBe(
      "https://express.api.dhl.com/mydhlapi/test/rates",
    );
    expect(header(net.sent[0]!, "authorization")).toBe(
      `Basic ${Buffer.from("dhl-key:dhl-secret").toString("base64")}`,
    );
    expect(net.body(0)).toMatchObject({
      accounts: [{ typeCode: "shipper", number: "123456789" }],
      plannedShippingDateAndTime: "2026-12-14T10:00:00GMT+00:00",
      unitOfMeasurement: "metric",
      isCustomsDeclarable: true,
      monetaryAmount: [
        { typeCode: "declaredValue", value: 490, currency: "EUR" },
      ],
      packages: [
        { weight: 0.412, dimensions: { length: 21, width: 15, height: 8 } },
      ],
      customerDetails: {
        shipperDetails: { cityName: "Tel Aviv", countryCode: "IL" },
        receiverDetails: {
          cityName: "Berlin",
          countryCode: "DE",
          postalCode: "10117",
        },
      },
    });
    expect(quotes).toEqual([
      {
        service: "P",
        serviceName: "EXPRESS WORLDWIDE",
        amountMinor: 31240,
        currency: "ILS",
        estimateFrom: "2026-12-16",
        estimateTo: "2026-12-16",
        transitDays: 2,
      },
    ]);
  });

  it("books a shipment with the customs lines and keeps the label and invoice", async () => {
    const net = network([
      [
        "/shipments",
        201,
        {
          shipmentTrackingNumber: "1234567890",
          packages: [{ trackingNumber: "JD014600006281230704" }],
          documents: [
            { imageFormat: "PDF", content: pdf, typeCode: "label" },
            { imageFormat: "PDF", content: pdf, typeCode: "invoice" },
          ],
          estimatedDeliveryDate: { estimatedDeliveryDate: "2026-12-16" },
        },
      ],
    ]);
    const booked = await dhlExpressAdapter(
      keys,
      "test",
      net.fetcher,
    ).createShipment(outbound);
    const body = net.body(0);
    expect(body.productCode).toBe("P");
    expect(body.pickup).toEqual({ isRequested: false });
    expect(body.customerReferences).toEqual([
      { value: "LX-ABC234", typeCode: "CU" },
    ]);
    expect(
      body.customerDetails.receiverDetails.contactInformation,
    ).toMatchObject({
      fullName: "Anna Schmidt",
      companyName: "Anna Schmidt",
      phone: "+4930123456",
    });
    expect(body.content.exportDeclaration.lineItems[0]).toMatchObject({
      description: "Solitaire ring",
      price: 490,
      quantity: { value: 1, unitOfMeasurement: "PCS" },
      commodityCodes: [{ typeCode: "outbound", value: "711319" }],
      manufacturerCountry: "IL",
    });
    expect(body.content.incoterm).toBe("DAP");
    expect(booked.trackingNumber).toBe("1234567890");
    expect(booked.documents.map((d) => d.kind)).toEqual([
      "label",
      "customs_invoice",
    ]);
    expect(booked.documents[0]!.data.toString()).toBe("%PDF-1.4 label");
    expect(booked.estimateFrom).toBe("2026-12-16");
  });

  it("books no return labels (MyDHL returns are made in MyDHL)", async () => {
    const net = network([]);
    await expect(
      dhlExpressAdapter(keys, "test", net.fetcher).createShipment({
        ...outbound,
        direction: "return",
      }),
    ).rejects.toThrow(/MyDHL/);
    expect(net.sent).toHaveLength(0);
  });

  it("reads tracking checkpoints, and an unknown number as not found", async () => {
    const net = network([
      [
        "/shipments/1234567890/tracking",
        200,
        {
          shipments: [
            {
              status: "transit",
              events: [
                {
                  date: "2026-12-14",
                  time: "11:05:00",
                  GMTOffset: "+02:00",
                  typeCode: "PU",
                  description: "Shipment picked up",
                  serviceArea: [{ description: "Tel Aviv-Israel" }],
                },
                {
                  date: "2026-12-16",
                  time: "08:10:00",
                  GMTOffset: "+01:00",
                  typeCode: "WC",
                  description: "With delivery courier",
                },
                {
                  date: "2026-12-16",
                  time: "14:30:00",
                  GMTOffset: "+01:00",
                  typeCode: "OK",
                  description: "Delivered",
                },
              ],
            },
          ],
        },
      ],
    ]);
    const adapter = dhlExpressAdapter(keys, "test", net.fetcher);
    const result = await adapter.track("1234567890");
    expect(result.found).toBe(true);
    expect(result.events.map((e) => e.status)).toEqual([
      "in_transit",
      "out_for_delivery",
      "delivered",
    ]);
    expect(result.events[0]!.occurredAt.toISOString()).toBe(
      "2026-12-14T09:05:00.000Z",
    );
    expect(result.events[0]!.location).toBe("Tel Aviv-Israel");
    expect((await adapter.track("0000000000")).found).toBe(false);
  });

  it("maps checkpoint codes and formats the planned time", () => {
    expect(dhlStatus("OK")).toBe("delivered");
    expect(dhlStatus("NH")).toBe("exception");
    expect(dhlStatus("RT")).toBe("returned_to_sender");
    expect(dhlStatus("SA")).toBeNull();
    expect(dhlStatus("AF")).toBe("in_transit");
    expect(dhlPlannedTime("2026-12-14")).toBe("2026-12-14T10:00:00GMT+00:00");
  });
});

describe("UPS", () => {
  const keys = {
    CLIENT_ID: "ups-id",
    CLIENT_SECRET: "ups-secret",
    ACCOUNT_NUMBER: "A1B2C3",
    TRACK_ALERT: "true",
  };
  const token: [string, number, unknown] = [
    "/security/v1/oauth/token",
    200,
    { access_token: "ups-token", expires_in: "14399", token_type: "Bearer" },
  ];

  it("gets a token once, then rates with the negotiated price and UPS's arrival date", async () => {
    const net = network([
      token,
      [
        "/api/rating/v2409/Shoptimeintransit",
        200,
        {
          RateResponse: {
            RatedShipment: [
              {
                Service: { Code: "65" },
                TotalCharges: { CurrencyCode: "ILS", MonetaryValue: "402.10" },
                NegotiatedRateCharges: {
                  TotalCharge: { CurrencyCode: "ILS", MonetaryValue: "355.00" },
                },
                TimeInTransit: {
                  ServiceSummary: {
                    EstimatedArrival: {
                      Arrival: { Date: "20261217" },
                      BusinessDaysInTransit: "3",
                    },
                  },
                },
              },
              {
                Service: { Code: "07" },
                TotalCharges: { CurrencyCode: "ILS", MonetaryValue: "520.00" },
              },
            ],
          },
        },
      ],
    ]);
    const adapter = upsAdapter(keys, "test", net.fetcher);
    const quotes = await adapter.quote(quoteInput);
    await adapter.quote(quoteInput);
    const tokenCalls = net.sent.filter((s) => s.url.includes("oauth"));
    expect(tokenCalls).toHaveLength(1);
    expect(tokenCalls[0]!.url).toBe(
      "https://wwwcie.ups.com/security/v1/oauth/token",
    );
    expect(header(tokenCalls[0]!, "authorization")).toBe(
      `Basic ${Buffer.from("ups-id:ups-secret").toString("base64")}`,
    );
    expect(header(tokenCalls[0]!, "x-merchant-id")).toBe("A1B2C3");
    expect(tokenCalls[0]!.init.body).toBe("grant_type=client_credentials");
    const rate = net.sent[1]!;
    expect(header(rate, "authorization")).toBe("Bearer ups-token");
    expect(header(rate, "transactionSrc")).toBe("luxera");
    const shipment = net.body(1).RateRequest.Shipment;
    expect(shipment.Shipper).toMatchObject({
      ShipperNumber: "A1B2C3",
      Address: { CountryCode: "IL" },
    });
    expect(shipment.ShipTo.Address).toMatchObject({
      City: "Berlin",
      CountryCode: "DE",
      ResidentialAddressIndicator: "",
    });
    expect(shipment.Package).toMatchObject({
      PackagingType: { Code: "02" },
      PackageWeight: { UnitOfMeasurement: { Code: "KGS" }, Weight: "0.412" },
      Dimensions: { UnitOfMeasurement: { Code: "CM" }, Length: "21" },
    });
    expect(shipment.InvoiceLineTotal).toEqual({
      CurrencyCode: "EUR",
      MonetaryValue: "490.00",
    });
    expect(shipment.DeliveryTimeInformation.Pickup.Date).toBe("20261214");
    expect(quotes[0]).toEqual({
      service: "65",
      serviceName: "UPS Worldwide Saver",
      amountMinor: 35500,
      currency: "ILS",
      estimateFrom: "2026-12-17",
      estimateTo: "2026-12-17",
      transitDays: 3,
    });
    expect(quotes[1]!.amountMinor).toBe(52000);
  });

  it("books a return label: the store's account pays, the customer sends to the store", async () => {
    const gif = Buffer.from("GIF89a").toString("base64");
    const net = network([
      token,
      [
        "/api/shipments/v2409/ship",
        200,
        {
          ShipmentResponse: {
            ShipmentResults: {
              ShipmentIdentificationNumber: "1Z999AA10123456784",
              PackageResults: [
                {
                  TrackingNumber: "1Z999AA10123456784",
                  ShippingLabel: {
                    ImageFormat: { Code: "GIF" },
                    GraphicImage: gif,
                  },
                },
              ],
              Form: {
                Image: { ImageFormat: { Code: "PDF" }, GraphicImage: pdf },
              },
            },
          },
        },
      ],
    ]);
    const booked = await upsAdapter(keys, "test", net.fetcher).createShipment({
      ...outbound,
      service: "65",
      shipper: customer,
      receiver: store,
      direction: "return",
    });
    const shipment = net.body(1).ShipmentRequest.Shipment;
    expect(shipment.ReturnService).toEqual({ Code: "9" });
    expect(shipment.Shipper).toMatchObject({
      ShipperNumber: "A1B2C3",
      Address: { City: "Tel Aviv" },
    });
    expect(shipment.ShipFrom.Address.City).toBe("Berlin");
    expect(shipment.ShipTo.Address.City).toBe("Tel Aviv");
    expect(shipment.PaymentInformation.ShipmentCharge).toEqual({
      Type: "01",
      BillShipper: { AccountNumber: "A1B2C3" },
    });
    expect(shipment.ShipmentServiceOptions.InternationalForms).toMatchObject({
      ReasonForExport: "RETURN",
      CurrencyCode: "EUR",
      Product: [
        {
          CommodityCode: "711319",
          OriginCountryCode: "IL",
          Unit: { Number: "1", Value: "490.00" },
        },
      ],
    });
    expect(net.body(1).ShipmentRequest.LabelSpecification).toEqual({
      LabelImageFormat: { Code: "GIF" },
    });
    expect(booked.trackingNumber).toBe("1Z999AA10123456784");
    expect(booked.documents.map((d) => [d.kind, d.contentType])).toEqual([
      ["label", "image/gif"],
      ["customs_invoice", "application/pdf"],
    ]);
  });

  it("voids a label, tracks a parcel and subscribes it to pushes", async () => {
    const net = network([
      token,
      [
        "/void/cancel/1Z999",
        200,
        { VoidShipmentResponse: { SummaryResult: { Status: { Code: "1" } } } },
      ],
      [
        "/api/track/v1/details/1Z999",
        200,
        {
          trackResponse: {
            shipment: [
              {
                package: [
                  {
                    activity: [
                      {
                        date: "20261217",
                        time: "103000",
                        gmtDate: "20261217",
                        gmtTime: "09:30:00",
                        status: {
                          type: "D",
                          code: "FS",
                          description: "DELIVERED ",
                        },
                        location: {
                          address: { city: "BERLIN", countryCode: "DE" },
                        },
                      },
                      {
                        date: "20261217",
                        time: "071500",
                        status: {
                          type: "I",
                          code: "OT",
                          description: "Out For Delivery Today",
                        },
                      },
                      {
                        date: "20261214",
                        time: "120000",
                        status: {
                          type: "M",
                          code: "MP",
                          description: "Shipper created a label",
                        },
                      },
                    ],
                    deliveryDate: [{ type: "DEL", date: "20261217" }],
                  },
                ],
              },
            ],
          },
        },
      ],
      [
        "/api/track/v2/subscription/standard/package",
        200,
        { validTrackingNumbers: ["1Z999AA10123456784"] },
      ],
    ]);
    const adapter = upsAdapter(keys, "test", net.fetcher);
    await adapter.cancelShipment!({
      trackingNumber: "1Z999AA10123456784",
      carrierShipmentId: "1Z999AA10123456784",
      originCountry: "IL",
    });
    expect(net.sent[1]!.init.method).toBe("DELETE");
    const result = await adapter.track("1Z999AA10123456784");
    expect(result.events.map((e) => e.status)).toEqual([
      "delivered",
      "out_for_delivery",
    ]);
    expect(result.events[0]!.occurredAt.toISOString()).toBe(
      "2026-12-17T09:30:00.000Z",
    );
    expect(result.events[0]!.location).toBe("BERLIN, DE");
    expect(header(net.sent[2]!, "transId")).toMatch(/^[a-f0-9]{32}$/);
    await adapter.subscribe!("1Z999AA10123456784", "IL");
    expect(net.body(3)).toEqual({
      locale: "en_US",
      countryCode: "IL",
      trackingNumberList: ["1Z999AA10123456784"],
    });
  });

  it("refuses a void UPS did not confirm", async () => {
    const net = network([
      token,
      [
        "/void/cancel/",
        400,
        {
          response: {
            errors: [{ code: "190117", message: "Void period has expired" }],
          },
        },
      ],
    ]);
    await expect(
      upsAdapter(keys, "test", net.fetcher).cancelShipment!({
        trackingNumber: "1Z1",
        carrierShipmentId: "1Z1",
        originCountry: "IL",
      }),
    ).rejects.toThrow(/Void period has expired/);
  });

  it("takes a push only as a tracking number to look up", () => {
    const adapter = upsAdapter(keys, "test", network([]).fetcher);
    const push = JSON.stringify({
      trackingNumber: "1Z999AA10123456784",
      activityStatus: { type: "D" },
    });
    const nudge = adapter.parseWebhook!({
      headers: new Headers(),
      rawBody: push,
    });
    expect(nudge).toMatchObject({
      ok: true,
      trackingNumbers: ["1Z999AA10123456784"],
      type: "D",
    });
    expect(
      adapter.parseWebhook!({ headers: new Headers(), rawBody: "{}" }),
    ).toMatchObject({ ok: false, status: 400 });
    expect(upsStatus("X", "")).toBe("exception");
    expect(upsStatus("I", "Out For Delivery Today")).toBe("out_for_delivery");
    expect(upsMoment("20261217", "093000", "+01:00")!.toISOString()).toBe(
      "2026-12-17T08:30:00.000Z",
    );
    expect(upsMoment("2026-12-17", "0930")).toBeNull();
  });
});

describe("FedEx", () => {
  const keys = {
    API_KEY: "fx-key",
    SECRET_KEY: "fx-secret",
    ACCOUNT_NUMBER: "510087020",
    WEBHOOK_TOKEN: "Abcdefghijklmnopqrstuvwxyz123",
  };
  const token: [string, number, unknown] = [
    "/oauth/token",
    200,
    { access_token: "fx-token", expires_in: 3599 },
  ];

  it("rates with the account rate, customs lines and FedEx's own pound code", async () => {
    const net = network([
      token,
      [
        "/rate/v1/rates/quotes",
        200,
        {
          output: {
            rateReplyDetails: [
              {
                serviceType: "FEDEX_INTERNATIONAL_PRIORITY",
                serviceName: "FedEx International Priority®",
                ratedShipmentDetails: [
                  { rateType: "LIST", totalNetCharge: 520.5, currency: "ILS" },
                  {
                    rateType: "ACCOUNT",
                    totalNetCharge: 410.25,
                    currency: "ILS",
                  },
                ],
                commit: { dateDetail: { dayFormat: "2026-12-16T10:30:00" } },
              },
            ],
          },
        },
      ],
    ]);
    const quotes = await fedexAdapter(keys, "test", net.fetcher).quote({
      ...quoteInput,
      currency: "GBP",
      destination: {
        ...customer,
        countryCode: "GB",
        city: "London",
        postalCode: "SW1A 1AA",
      },
    });
    expect(net.sent[0]!.url).toBe("https://apis-sandbox.fedex.com/oauth/token");
    expect(String(net.sent[0]!.init.body)).toBe(
      "grant_type=client_credentials&client_id=fx-key&client_secret=fx-secret",
    );
    const body = net.body(1);
    expect(body.accountNumber).toEqual({ value: "510087020" });
    expect(body.rateRequestControlParameters).toEqual({
      returnTransitTimes: true,
    });
    expect(body.requestedShipment).toMatchObject({
      pickupType: "DROPOFF_AT_FEDEX_LOCATION",
      packagingType: "YOUR_PACKAGING",
      rateRequestType: ["ACCOUNT", "LIST"],
      recipient: { address: { countryCode: "GB", residential: true } },
      requestedPackageLineItems: [
        {
          weight: { units: "KG", value: 0.412 },
          dimensions: { length: 21, width: 15, height: 8, units: "CM" },
        },
      ],
      customsClearanceDetail: {
        dutiesPayment: { paymentType: "RECIPIENT" },
        commodities: [
          {
            customsValue: { amount: 490, currency: "UKL" },
            harmonizedCode: "711319",
            countryOfManufacture: "IL",
          },
        ],
      },
    });
    expect(quotes).toEqual([
      {
        service: "FEDEX_INTERNATIONAL_PRIORITY",
        serviceName: "FedEx International Priority®",
        amountMinor: 41025,
        currency: "ILS",
        estimateFrom: "2026-12-16",
        estimateTo: "2026-12-16",
        transitDays: null,
      },
    ]);
    expect(fedexCurrency("EUR")).toBe("EUR");
  });

  it("books a return label paid by the store's account, and voids one", async () => {
    const net = network([
      token,
      [
        "/ship/v1/shipments/cancel",
        200,
        { output: { cancelledShipment: true } },
      ],
      [
        "/ship/v1/shipments",
        200,
        {
          output: {
            transactionShipments: [
              {
                masterTrackingNumber: "794953535000",
                pieceResponses: [
                  {
                    trackingNumber: "794953535000",
                    packageDocuments: [
                      {
                        contentType: "LABEL",
                        docType: "PDF",
                        encodedLabel: pdf,
                      },
                    ],
                  },
                ],
                shipmentDocuments: [
                  {
                    contentType: "COMMERCIAL_INVOICE",
                    docType: "PDF",
                    encodedLabel: pdf,
                  },
                ],
              },
            ],
          },
        },
      ],
    ]);
    const adapter = fedexAdapter(keys, "test", net.fetcher);
    const booked = await adapter.createShipment({
      ...outbound,
      service: "FEDEX_INTERNATIONAL_PRIORITY",
      shipper: customer,
      receiver: store,
      direction: "return",
    });
    const shipment = net.body(1).requestedShipment;
    expect(shipment.returnShipmentDetail).toEqual({
      returnType: "PRINT_RETURN_LABEL",
    });
    expect(shipment.shippingChargesPayment).toEqual({
      paymentType: "RECIPIENT",
      payor: { responsibleParty: { accountNumber: { value: "510087020" } } },
    });
    expect(shipment.shipper.address.city).toBe("Berlin");
    expect(shipment.recipients[0].address.city).toBe("Tel Aviv");
    expect(shipment.labelSpecification).toEqual({
      imageType: "PDF",
      labelStockType: "PAPER_85X11_TOP_HALF_LABEL",
    });
    expect(
      shipment.shippingDocumentSpecification.shippingDocumentTypes,
    ).toEqual(["COMMERCIAL_INVOICE"]);
    expect(booked.trackingNumber).toBe("794953535000");
    expect(booked.documents.map((d) => d.kind)).toEqual([
      "label",
      "customs_invoice",
    ]);

    await adapter.cancelShipment!({
      trackingNumber: "794953535000",
      carrierShipmentId: "794953535000",
      originCountry: "IL",
    });
    const cancel = net.sent[2]!;
    expect(cancel.init.method).toBe("PUT");
    expect(net.body(2)).toMatchObject({
      trackingNumber: "794953535000",
      deletionControl: "DELETE_ALL_PACKAGES",
      senderCountryCode: "IL",
    });
  });

  it("reads scans and FedEx's delivery window; an unknown number is not found", async () => {
    const net = network([
      token,
      [
        "/track/v1/trackingnumbers",
        200,
        {
          output: {
            completeTrackResults: [
              {
                trackResults: [
                  {
                    scanEvents: [
                      {
                        date: "2026-12-15T18:02:00+01:00",
                        eventType: "AR",
                        derivedStatusCode: "IT",
                        eventDescription: "At local FedEx facility",
                        scanLocation: { city: "PARIS", countryCode: "FR" },
                      },
                      {
                        date: "2026-12-14T09:00:00+02:00",
                        eventType: "OC",
                        derivedStatusCode: "OC",
                        eventDescription: "Shipment information sent to FedEx",
                      },
                    ],
                    estimatedDeliveryTimeWindow: {
                      window: {
                        begins: "2026-12-16T09:00:00",
                        ends: "2026-12-17T18:00:00",
                      },
                    },
                  },
                ],
              },
            ],
          },
        },
      ],
    ]);
    const result = await fedexAdapter(keys, "test", net.fetcher).track(
      "794953535000",
    );
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({
      status: "in_transit",
      code: "AR",
      location: "PARIS, FR",
    });
    expect(result.estimateFrom).toBe("2026-12-16");
    expect(result.estimateTo).toBe("2026-12-17");

    const missing = network([
      token,
      [
        "/track/v1/trackingnumbers",
        200,
        {
          output: {
            completeTrackResults: [
              {
                trackResults: [
                  { error: { code: "TRACKING.TRACKINGNUMBER.NOTFOUND" } },
                ],
              },
            ],
          },
        },
      ],
    ]);
    expect(
      (await fedexAdapter(keys, "test", missing.fetcher).track("000")).found,
    ).toBe(false);
    expect(fedexStatus("DL")).toBe("delivered");
    expect(fedexStatus("OD")).toBe("out_for_delivery");
    expect(fedexStatus("DE")).toBe("exception");
  });

  it("accepts a push only with a valid signature, then just names the tracking numbers", () => {
    const adapter = fedexAdapter(keys, "test", network([]).fetcher);
    const body = JSON.stringify({
      trackingNumber: "794953535000",
      events: [{ trackingNumber: "794953535000" }],
    });
    const mac = createHmac("sha256", keys.WEBHOOK_TOKEN).update(body).digest();
    const signed = (value: string, name = "fdx-signature") =>
      adapter.parseWebhook!({
        headers: new Headers({ [name]: value }),
        rawBody: body,
      });
    expect(signed(mac.toString("base64"))).toMatchObject({
      ok: true,
      trackingNumbers: ["794953535000"],
    });
    expect(signed(mac.toString("hex"), "x-fedex-signature")).toMatchObject({
      ok: true,
    });
    expect(signed("forged")).toMatchObject({ ok: false, status: 401 });
    const changed = createHmac("sha256", keys.WEBHOOK_TOKEN)
      .update(`${body} `)
      .digest("base64");
    expect(signed(changed)).toMatchObject({ ok: false, status: 401 });
    const unsigned = fedexAdapter(
      { ...keys, WEBHOOK_TOKEN: undefined },
      "test",
      network([]).fetcher,
    );
    expect(
      unsigned.parseWebhook!({ headers: new Headers(), rawBody: body }),
    ).toMatchObject({ ok: false, status: 404 });
    expect(fedexSignatureValid(body, null, keys.WEBHOOK_TOKEN)).toBe(false);
    expect(
      trackingNumbersIn({
        a: [{ trackingNumber: "1" }, { trackingNumber: "794953535000" }],
      }),
    ).toEqual(["794953535000"]);
  });
});

describe("carrier keys", () => {
  it("are read per mode and checked for shape; hand-booked carriers need none", () => {
    const source = {
      DHL_EXPRESS_TEST_API_KEY: "k",
      DHL_EXPRESS_TEST_API_SECRET: "s",
      DHL_EXPRESS_TEST_ACCOUNT_NUMBER: "123456789",
      DHL_EXPRESS_LIVE_ACCOUNT_NUMBER: "12",
      FEDEX_TEST_API_KEY: "k",
      FEDEX_TEST_SECRET_KEY: "s",
      FEDEX_TEST_ACCOUNT_NUMBER: "510087020",
      FEDEX_TEST_WEBHOOK_TOKEN: "short",
    };
    expect(readCarrierKeys("dhl_express", "test", source).keys).not.toBeNull();
    const live = readCarrierKeys("dhl_express", "live", source);
    expect(live.keys).toBeNull();
    expect(live.missing).toEqual([
      "DHL_EXPRESS_LIVE_API_KEY",
      "DHL_EXPRESS_LIVE_API_SECRET",
    ]);
    expect(live.problems.join(" ")).toContain(
      "DHL_EXPRESS_LIVE_ACCOUNT_NUMBER",
    );
    expect(
      readCarrierKeys("fedex", "test", source).problems.join(" "),
    ).toContain("WEBHOOK_TOKEN");
    expect(readCarrierKeys("hfd", "test", {}).keys).toEqual({});
  });
});
