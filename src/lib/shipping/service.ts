import "server-only";
import type { Database } from "@/db/connect";
import type * as s from "@/db/schema";
import type { AddressSnapshot } from "@/db/schema/commerce";
import { notifyShipment } from "@/lib/messages/service";
import {
  priceCarrierMethods,
  type CarrierPrice,
  type CarrierResolver,
  type PricingBag,
  type ShippingNotifier,
} from "./core";
import { carrierAdapterFor, carrierStates, shippingMode } from "./registry";

/** Adapters built from this server's keys for its shipping mode. */
export const carrierResolver: CarrierResolver = (code) =>
  carrierAdapterFor(code);

/** Live carrier prices for the checkout: only carriers switched on and with keys in this mode. */
export function checkoutPricer(db: Database) {
  return async (input: {
    methods: Array<typeof s.shippingMethods.$inferSelect>;
    destination: AddressSnapshot;
    bag: PricingBag;
  }): Promise<Map<string, CarrierPrice>> => {
    const mode = shippingMode();
    const ready = (await carrierStates(db, mode))
      .filter((state) => state.enabled && state.configured)
      .map((state) => state.code);
    return priceCarrierMethods(db, {
      ...input,
      mode,
      resolve: carrierResolver,
      enabled: ready,
    });
  };
}

/**
 * Tells the customer a parcel is on its way or has arrived, once per parcel and kind: by email, and
 * by SMS or WhatsApp when they asked for updates there (src/lib/messages/service.ts).
 */
export function onShipmentNotice(db: Database): ShippingNotifier {
  return async ({ kind, shipmentId }) => {
    await notifyShipment(db, shipmentId, kind);
  };
}
