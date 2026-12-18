/*
 * Shipping, from the command line (the admin screens for this come in phase F).
 *   npm run shipping                                   what is set up, for test and live
 *   npm run shipping -- enable dhl_express             switch a carrier on (test mode unless --live)
 *   npm run shipping -- disable dhl_express
 *   npm run shipping -- origin --name "LUXÉRA" --phone +97231234567 --line1 "…" --city "Tel Aviv" \
 *                             --postal 6100000 [--company … --email … --line2 … --country IL]
 *   npm run shipping -- box --size 200x150x80 --weight 250      usual box (mm) and its empty weight (g)
 *   npm run shipping -- ship LX-ABC234 --carrier ups [--service 65] [--weight 400 --size 200x150x80]
 *   npm run shipping -- return LX-ABC234 --carrier fedex [--service FEDEX_INTERNATIONAL_PRIORITY]
 *   npm run shipping -- record LX-ABC234 --carrier hfd --tracking 123456789 [--return]
 *   npm run shipping -- track LX-ABC234
 *   npm run shipping -- cancel LX-ABC234 [--tracking 1Z…]
 *   npm run shipping -- labels LX-ABC234                saves the order's labels in .data/labels
 * Labels and tracking use the server's SHIPPING_MODE. Keys go in .env.local, never here.
 * Stop the dev server first when using the local database.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import "./load-env";
import {
  type Database,
  connectFromEnv,
  migrateIfLocal,
} from "../src/db/connect";
import * as s from "../src/db/schema";
import { carrierCodes } from "../src/db/schema/shipping";
import { seedReferenceData } from "../src/db/seed/reference";
import {
  carrierCapabilities,
  isCarrierCode,
  type CarrierCode,
} from "../src/lib/shipping/capabilities";
import {
  ShippingRefused,
  cancelShipment,
  createShipment,
  orderShipments,
  recordShipment,
  refreshTracking,
  saveBox,
  saveOrigin,
  shippingSettings,
} from "../src/lib/shipping/core";
import {
  carrierStates,
  setCarrierEnabled,
  shippingMode,
} from "../src/lib/shipping/registry";
import { carrierResolver, onShipmentNotice } from "../src/lib/shipping/service";

const actor = { label: "owner (shipping script)" };

function options(args: string[]) {
  const named: Record<string, string> = {};
  const plain: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg.startsWith("--")) {
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        named[arg.slice(2)] = next;
        i++;
      } else named[arg.slice(2)] = "true";
    } else plain.push(arg);
  }
  return { named, plain };
}

function size(value: string | undefined) {
  const match = /^(\d+)x(\d+)x(\d+)$/i.exec(value ?? "");
  if (!match) return null;
  return {
    lengthMm: Number(match[1]),
    widthMm: Number(match[2]),
    heightMm: Number(match[3]),
  };
}

async function findOrder(db: Database, number: string | undefined) {
  if (!number) throw new ShippingRefused("Name the order, e.g. LX-ABC234.");
  const [order] = await db
    .select()
    .from(s.orders)
    .where(eq(s.orders.number, number.toUpperCase()));
  if (!order) throw new ShippingRefused(`There is no order ${number}.`);
  return order;
}

function carrierFrom(value: string | undefined): CarrierCode {
  if (!value || !isCarrierCode(value))
    throw new ShippingRefused(
      `Name a carrier with --carrier: ${carrierCodes.join(", ")}.`,
    );
  return value;
}

async function saveLabels(db: Database, orderId: string, number: string) {
  const folder = path.join(process.cwd(), ".data", "labels");
  mkdirSync(folder, { recursive: true });
  const parcels = await orderShipments(db, orderId);
  const saved: string[] = [];
  for (const parcel of parcels) {
    const documents = await db
      .select()
      .from(s.shipmentDocuments)
      .where(eq(s.shipmentDocuments.shipmentId, parcel.id));
    for (const document of documents) {
      const extension =
        document.contentType === "application/pdf"
          ? "pdf"
          : document.contentType === "image/gif"
            ? "gif"
            : document.contentType === "image/png"
              ? "png"
              : "zpl";
      const file = path.join(
        folder,
        `${number}-${parcel.trackingNumber ?? parcel.id}-${document.kind}.${extension}`,
      );
      writeFileSync(file, document.data);
      saved.push(file);
    }
  }
  return saved;
}

async function main() {
  const { named, plain } = options(process.argv.slice(2));
  const [command = "status", subject] = plain;
  const connection = connectFromEnv();
  try {
    await migrateIfLocal(connection);
    await seedReferenceData(connection.db);
    const db = connection.db;

    switch (command) {
      case "status": {
        const { origin, box } = await shippingSettings(db);
        console.log(`\nServer ships in ${shippingMode().toUpperCase()} mode.`);
        console.log(
          origin
            ? `Store address: ${origin.name}, ${origin.line1}, ${origin.city} ${origin.postalCode ?? ""} ${origin.countryCode}`
            : "Store address: not set (carriers cannot price or book without it).",
        );
        console.log(
          box
            ? `Usual box: ${box.lengthMm}×${box.widthMm}×${box.heightMm} mm, ${box.weightGrams} g empty.`
            : "Usual box: not set (carriers cannot price without it).",
        );
        for (const environment of ["test", "live"] as const) {
          console.log(`\n${environment.toUpperCase()} mode`);
          for (const state of await carrierStates(db, environment)) {
            const c = state.capabilities;
            const keys =
              c.booking === "manual"
                ? "booked by hand in the carrier's own system"
                : state.configured
                  ? "keys present"
                  : state.problems.length > 0
                    ? `keys wrong: ${state.problems.join("; ")}`
                    : `keys missing: ${state.missing.join(", ")}`;
            const can = [
              c.rates && "live rates",
              c.labels && "labels",
              c.tracking && "tracking",
              c.cancellation && "cancelling",
              c.returns && "return labels",
              c.webhooks && "pushes",
            ].filter(Boolean);
            console.log(
              `  ${c.name.padEnd(12)} ${state.enabled ? "ON " : "off"}  ${keys}` +
                (can.length ? `\n               can: ${can.join(", ")}` : "") +
                (c.note ? `\n               ${c.note}` : ""),
            );
          }
        }
        console.log(
          "\nA carrier's live prices show at checkout only when it is ON, its keys are present for the server's mode, the store address and box are set, and a delivery method uses it.",
        );
        return;
      }
      case "enable":
      case "disable": {
        const code = carrierFrom(subject);
        const mode = named.live ? "live" : "test";
        await setCarrierEnabled(db, code, mode, command === "enable");
        console.log(
          `${carrierCapabilities[code].name} is ${command === "enable" ? "ON" : "off"} in ${mode} mode.`,
        );
        if (command === "enable") {
          const [state] = (await carrierStates(db, mode)).filter(
            (c) => c.code === code,
          );
          if (
            state &&
            !state.configured &&
            state.capabilities.booking === "api"
          )
            console.log(
              `Its live prices and labels wait for its ${mode} keys in .env.local: ${[...state.missing, ...state.problems].join(", ")}`,
            );
        }
        return;
      }
      case "origin": {
        await saveOrigin(db, {
          name: named.name ?? "",
          company: named.company,
          phone: named.phone ?? "",
          email: named.email,
          line1: named.line1 ?? "",
          line2: named.line2,
          city: named.city ?? "",
          region: named.region,
          postalCode: named.postal,
          countryCode: (named.country ?? "IL").toUpperCase(),
        });
        console.log("The store's sending address is saved.");
        return;
      }
      case "box": {
        const measured = size(named.size);
        if (!measured)
          throw new ShippingRefused(
            "Give --size as LxWxH in millimetres, e.g. 200x150x80.",
          );
        await saveBox(db, { ...measured, weightGrams: Number(named.weight) });
        console.log("The usual box is saved.");
        return;
      }
      case "ship":
      case "return": {
        const order = await findOrder(db, subject);
        const carrier = carrierFrom(named.carrier);
        const measured = size(named.size);
        const parcel =
          named.weight && measured
            ? { ...measured, weightGrams: Number(named.weight) }
            : undefined;
        const booked = await createShipment(
          db,
          carrierResolver,
          {
            orderId: order.id,
            carrierCode: carrier,
            service: named.service,
            parcel,
            direction: command === "return" ? "return" : "outbound",
            mode: shippingMode(),
            actor,
          },
          onShipmentNotice(db),
        );
        console.log(
          `${carrierCapabilities[carrier].name} booked ${command === "return" ? "a return for " : ""}order ${order.number}: tracking number ${booked.trackingNumber}.`,
        );
        for (const file of await saveLabels(db, order.id, order.number))
          console.log(`  saved ${file}`);
        return;
      }
      case "record": {
        const order = await findOrder(db, subject);
        const carrier = carrierFrom(named.carrier);
        if (!named.tracking)
          throw new ShippingRefused("Give the --tracking number.");
        await recordShipment(
          db,
          {
            orderId: order.id,
            carrierCode: carrier,
            trackingNumber: named.tracking,
            direction: named.return ? "return" : "outbound",
            mode: shippingMode(),
            actor,
          },
          onShipmentNotice(db),
        );
        console.log(
          `Recorded ${carrierCapabilities[carrier].name} parcel ${named.tracking.toUpperCase()} for order ${order.number}.`,
        );
        return;
      }
      case "track": {
        const order = await findOrder(db, subject);
        const parcels = await orderShipments(db, order.id);
        if (parcels.length === 0) {
          console.log(`Order ${order.number} has no parcels yet.`);
          return;
        }
        for (const parcel of parcels) {
          await refreshTracking(
            db,
            carrierResolver,
            parcel.id,
            "poll",
            onShipmentNotice(db),
          ).catch((error: unknown) =>
            console.log(
              `  (${parcel.trackingNumber}: ${(error as Error).message})`,
            ),
          );
        }
        for (const parcel of await orderShipments(db, order.id)) {
          console.log(
            `\n${parcel.isReturn ? "Return " : ""}${parcel.carrierCode} ${parcel.trackingNumber ?? "(no number)"}: ${parcel.status}`,
          );
          for (const event of parcel.events)
            console.log(
              `  ${event.occurredAt.toISOString().slice(0, 16).replace("T", " ")}  ${event.description ?? event.status}${event.location ? ` (${event.location})` : ""}`,
            );
        }
        return;
      }
      case "cancel": {
        const order = await findOrder(db, subject);
        const parcels = (await orderShipments(db, order.id)).filter((parcel) =>
          named.tracking
            ? parcel.trackingNumber === named.tracking.toUpperCase()
            : true,
        );
        if (parcels.length !== 1)
          throw new ShippingRefused(
            parcels.length === 0
              ? "No such parcel on this order."
              : "The order has several parcels: say which with --tracking.",
          );
        const result = await cancelShipment(
          db,
          carrierResolver,
          parcels[0]!.id,
          actor,
        );
        console.log(
          result.voidedWithCarrier
            ? "Cancelled, and the label was voided with the carrier."
            : "Cancelled here. Don't hand the parcel over: this carrier has no call to void a label.",
        );
        return;
      }
      case "labels": {
        const order = await findOrder(db, subject);
        const saved = await saveLabels(db, order.id, order.number);
        console.log(
          saved.length
            ? saved.map((f) => `saved ${f}`).join("\n")
            : "No labels on this order.",
        );
        return;
      }
      default:
        throw new ShippingRefused(
          "Commands: status, enable, disable, origin, box, ship, return, record, track, cancel, labels.",
        );
    }
  } finally {
    await connection.close();
  }
}

main().catch((error: unknown) => {
  if (error instanceof ShippingRefused) {
    console.error(error.message);
    process.exit(2);
  }
  console.error(error);
  process.exit(1);
});
