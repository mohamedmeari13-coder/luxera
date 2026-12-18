import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  lt,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { auditStaff } from "@/lib/audit";
import { releaseRewards } from "@/lib/marketing/loyalty";
import { loadOrder, releaseStock } from "@/lib/orders/core";
import {
  refreshPayment,
  stopOpenAttempts,
  type Resolver,
} from "@/lib/payments/core";
import { orderShipments } from "@/lib/shipping/core";

/*
 * Orders as staff see and move them. Payment states only ever come from the payment providers (the
 * engine of phase D); staff move a paid order through preparation, cancel orders that were not sent,
 * and keep notes. Parcels move an order to shipped and delivered (phase E's engine).
 */

export class OrderRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OrderRefused";
  }
}

export const ORDER_PAGE = 25;

export const orderViews = {
  all: "All",
  to_ship: "To send",
  unpaid: "Awaiting payment",
  refunds: "Money to give back",
  closed: "Cancelled or unpaid",
} as const;
export type OrderViewKey = keyof typeof orderViews;
export const isOrderView = (value: string): value is OrderViewKey =>
  value in orderViews;

export const statusWords: Record<string, string> = {
  pending_payment: "Awaiting payment",
  paid: "Paid",
  processing: "Being prepared",
  ready_to_ship: "Ready to send",
  shipped: "Sent",
  delivered: "Delivered",
  completed: "Completed",
  cancelled: "Cancelled",
  payment_failed: "Payment failed",
  expired: "Not paid in time",
};

export const paymentWords: Record<string, string> = {
  unpaid: "Unpaid",
  pending: "Payment pending",
  authorized: "Authorised",
  paid: "Paid",
  partially_refunded: "Partly refunded",
  refunded: "Refunded",
  failed: "Failed",
};

export const fulfilmentWords: Record<string, string> = {
  unfulfilled: "None yet",
  partially_fulfilled: "Some",
  fulfilled: "All",
  partially_returned: "Some came back",
  returned: "All came back",
};

/** A payment label beside the order status only where it says something the status does not. */
export function showPaymentLabel(paymentStatus: string): boolean {
  return ["authorized", "partially_refunded", "refunded"].includes(
    paymentStatus,
  );
}

const TO_SHIP = ["paid", "processing", "ready_to_ship"] as const;
const CLOSED = ["cancelled", "payment_failed", "expired"] as const;

/** Payment events that mean money came in that the store must give back. */
const NEEDS_REFUND = ["duplicate_capture", "captured_after_cancel"];

/**
 * Orders whose customer paid more than the store keeps: paid twice, paid after cancelling, or a
 * cancelled paid order not yet refunded in full. Refunds waiting for the back office count too.
 */
function owesMoney(): SQL {
  return sql`(
    EXISTS (SELECT 1 FROM ${s.refunds} r WHERE r.order_id = "orders"."id" AND r.status IN ('requested', 'pending'))
    OR EXISTS (SELECT 1 FROM ${s.paymentEvents} e JOIN ${s.payments} p ON p.id = e.payment_id
               WHERE p.order_id = "orders"."id" AND e.type IN (${sql.join(
                 NEEDS_REFUND.map((type) => sql`${type}`),
                 sql`, `,
               )}) AND p.refunded_minor < p.captured_minor)
    OR ("orders"."status" = 'cancelled' AND "orders"."paid_at" IS NOT NULL AND "orders"."payment_status" <> 'refunded')
  )`;
}

export type OrderFilter = {
  q?: string;
  view?: OrderViewKey;
  country?: string;
  currency?: string;
  from?: Date;
  to?: Date;
  page?: number;
};

export async function listOrders(db: Database, filter: OrderFilter) {
  const conditions: SQL[] = [];
  const q = filter.q?.trim();
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conditions.push(
      or(
        ilike(s.orders.number, like),
        ilike(s.orders.email, like),
        ilike(s.orders.phone, like),
        sql`${s.orders.shippingAddress}->>'fullName' ILIKE ${like}`,
        sql`EXISTS (SELECT 1 FROM ${s.shipments} sh WHERE sh.order_id = "orders"."id" AND sh.tracking_number ILIKE ${like})`,
      )!,
    );
  }
  switch (filter.view) {
    case "to_ship":
      conditions.push(inArray(s.orders.status, [...TO_SHIP]));
      break;
    case "unpaid":
      conditions.push(eq(s.orders.status, "pending_payment"));
      break;
    case "refunds":
      conditions.push(owesMoney());
      break;
    case "closed":
      conditions.push(inArray(s.orders.status, [...CLOSED]));
      break;
  }
  if (filter.country)
    conditions.push(
      sql`${s.orders.shippingAddress}->>'countryCode' = ${filter.country}`,
    );
  if (filter.currency)
    conditions.push(eq(s.orders.currencyCode, filter.currency));
  if (filter.from) conditions.push(gte(s.orders.placedAt, filter.from));
  if (filter.to) conditions.push(lt(s.orders.placedAt, filter.to));
  const where = conditions.length ? and(...conditions) : undefined;
  const [count] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.orders)
    .where(where);
  const total = count?.n ?? 0;
  const pages = Math.max(1, Math.ceil(total / ORDER_PAGE));
  const page = Math.min(Math.max(1, filter.page ?? 1), pages);
  const rows = await db
    .select({
      id: s.orders.id,
      number: s.orders.number,
      email: s.orders.email,
      name: sql<string | null>`${s.orders.shippingAddress}->>'fullName'`,
      country: sql<string | null>`${s.orders.shippingAddress}->>'countryCode'`,
      status: s.orders.status,
      paymentStatus: s.orders.paymentStatus,
      totalMinor: s.orders.totalMinor,
      currency: s.orders.currencyCode,
      placedAt: s.orders.placedAt,
      pieces: sql<number>`(SELECT coalesce(sum(oi.quantity), 0)::int FROM ${s.orderItems} oi WHERE oi.order_id = "orders"."id")`,
      owes: sql<boolean>`${owesMoney()}`,
    })
    .from(s.orders)
    .where(where)
    .orderBy(
      filter.view === "to_ship"
        ? asc(s.orders.paidAt)
        : desc(s.orders.placedAt),
    )
    .limit(ORDER_PAGE)
    .offset((page - 1) * ORDER_PAGE);
  return { rows, total, pages, page };
}

/** How many orders wait in each working view, for the tabs. */
export async function orderCounts(db: Database) {
  const [row] = await db
    .select({
      to_ship: sql<number>`count(*) FILTER (WHERE ${inArray(s.orders.status, [...TO_SHIP])})::int`,
      unpaid: sql<number>`count(*) FILTER (WHERE ${s.orders.status} = 'pending_payment')::int`,
      refunds: sql<number>`count(*) FILTER (WHERE ${owesMoney()})::int`,
    })
    .from(s.orders);
  return row ?? { to_ship: 0, unpaid: 0, refunds: 0 };
}

export async function loadAdminOrder(db: Database, number: string) {
  const order = await loadOrder(db, { number });
  if (!order) return null;
  const [
    payments,
    events,
    refunds,
    parcels,
    cancelledParcels,
    notes,
    customer,
  ] = await Promise.all([
    db
      .select()
      .from(s.payments)
      .where(eq(s.payments.orderId, order.id))
      .orderBy(asc(s.payments.createdAt)),
    db
      .select({
        id: s.paymentEvents.id,
        paymentId: s.paymentEvents.paymentId,
        type: s.paymentEvents.type,
        fromStatus: s.paymentEvents.fromStatus,
        toStatus: s.paymentEvents.toStatus,
        amountMinor: s.paymentEvents.amountMinor,
        source: s.paymentEvents.source,
        createdAt: s.paymentEvents.createdAt,
        actor: s.adminUsers.displayName,
      })
      .from(s.paymentEvents)
      .innerJoin(s.payments, eq(s.payments.id, s.paymentEvents.paymentId))
      .leftJoin(
        s.adminUsers,
        eq(s.adminUsers.userId, s.paymentEvents.actorUserId),
      )
      .where(eq(s.payments.orderId, order.id))
      .orderBy(asc(s.paymentEvents.createdAt)),
    db
      .select({
        id: s.refunds.id,
        paymentId: s.refunds.paymentId,
        amountMinor: s.refunds.amountMinor,
        currencyCode: s.refunds.currencyCode,
        reason: s.refunds.reason,
        status: s.refunds.status,
        failureMessage: s.refunds.failureMessage,
        createdAt: s.refunds.createdAt,
        completedAt: s.refunds.completedAt,
        actor: s.adminUsers.displayName,
      })
      .from(s.refunds)
      .leftJoin(
        s.adminUsers,
        eq(s.adminUsers.userId, s.refunds.createdByUserId),
      )
      .where(eq(s.refunds.orderId, order.id))
      .orderBy(asc(s.refunds.createdAt)),
    orderShipments(db, order.id),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(s.shipments)
      .where(
        and(
          eq(s.shipments.orderId, order.id),
          eq(s.shipments.status, "cancelled"),
        ),
      ),
    db
      .select({
        id: s.orderNotes.id,
        body: s.orderNotes.body,
        createdAt: s.orderNotes.createdAt,
        author: s.adminUsers.displayName,
      })
      .from(s.orderNotes)
      .leftJoin(
        s.adminUsers,
        eq(s.adminUsers.userId, s.orderNotes.authorUserId),
      )
      .where(eq(s.orderNotes.orderId, order.id))
      .orderBy(desc(s.orderNotes.createdAt)),
    order.userId
      ? db
          .select({
            id: s.users.id,
            email: s.users.email,
            name: s.users.name,
            // Written out: in a select list drizzle prints the column without its table, and inside
            // the subquery a bare "id" would be the order's own id.
            orders: sql<number>`(SELECT count(*)::int FROM ${s.orders} o WHERE o.user_id = "users"."id" AND o.paid_at IS NOT NULL)`,
          })
          .from(s.users)
          .where(eq(s.users.id, order.userId))
          .then((rows) => rows[0] ?? null)
      : Promise.resolve(null),
  ]);
  const documents = parcels.length
    ? await db
        .select({
          id: s.shipmentDocuments.id,
          shipmentId: s.shipmentDocuments.shipmentId,
          kind: s.shipmentDocuments.kind,
        })
        .from(s.shipmentDocuments)
        .where(
          inArray(
            s.shipmentDocuments.shipmentId,
            parcels.map((parcel) => parcel.id),
          ),
        )
    : [];
  const [owes] = await db
    .select({ owes: sql<boolean>`${owesMoney()}` })
    .from(s.orders)
    .where(eq(s.orders.id, order.id));
  const captured = payments.reduce((sum, row) => sum + row.capturedMinor, 0);
  const refunded = payments.reduce((sum, row) => sum + row.refundedMinor, 0);
  const waiting = refunds
    .filter((row) => row.status === "requested" || row.status === "pending")
    .reduce((sum, row) => sum + row.amountMinor, 0);
  return {
    order,
    payments,
    events,
    refunds,
    parcels,
    cancelledParcels: cancelledParcels[0]?.n ?? 0,
    documents,
    notes,
    customer,
    money: {
      captured,
      refunded,
      waiting,
      /** What the store keeps for this order: nothing once it is cancelled. */
      keeps:
        order.status === "cancelled" ? 0 : Math.min(captured, order.totalMinor),
      owes: owes?.owes ?? false,
    },
    duplicateCaptures: events.filter((event) =>
      NEEDS_REFUND.includes(event.type),
    ),
  };
}

export type AdminOrder = NonNullable<
  Awaited<ReturnType<typeof loadAdminOrder>>
>;

/** The steps staff take by hand. Sent and delivered follow the parcels. */
const STEPS: Record<string, string[]> = {
  paid: ["processing", "ready_to_ship"],
  processing: ["ready_to_ship"],
  ready_to_ship: ["processing"],
  delivered: ["completed"],
};

export function nextSteps(status: string): string[] {
  return STEPS[status] ?? [];
}

export async function setOrderStatus(
  db: Database,
  orderId: string,
  to: string,
  actorUserId: string,
): Promise<void> {
  const before = await db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(s.orders)
      .where(eq(s.orders.id, orderId))
      .for("update");
    if (!order) throw new OrderRefused("There is no such order.");
    if (!nextSteps(order.status).includes(to))
      throw new OrderRefused(
        `An order that is ${statusWords[order.status]?.toLowerCase() ?? order.status} cannot be marked ${statusWords[to]?.toLowerCase() ?? to}.`,
      );
    await tx
      .update(s.orders)
      .set({
        status: to as (typeof s.orders.$inferSelect)["status"],
        updatedAt: sql`now()`,
      })
      .where(eq(s.orders.id, orderId));
    return order.status;
  });
  await auditStaff(db, {
    action: "order.status_changed",
    actorUserId,
    entityType: "order",
    entityId: orderId,
    before: { status: before },
    after: { status: to },
  });
}

/**
 * Cancels an order that has not left. An unpaid order lets go of its held pieces and its open
 * payment pages are closed; a paid one puts its pieces back on hand, and its money is then shown as
 * to be given back until it is refunded.
 */
export async function cancelOrder(
  db: Database,
  orderId: string,
  reason: string,
  actorUserId: string,
  resolve: Resolver,
): Promise<{ wasPaid: boolean }> {
  const why = reason.trim().slice(0, 300);
  if (!why)
    throw new OrderRefused("Say why the order is cancelled, for the record.");
  const [first] = await db
    .select()
    .from(s.orders)
    .where(eq(s.orders.id, orderId));
  if (!first) throw new OrderRefused("There is no such order.");
  if (first.status === "pending_payment")
    await stopOpenAttempts(db, orderId, resolve, null);
  const outcome = await db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(s.orders)
      .where(eq(s.orders.id, orderId))
      .for("update");
    if (!order) throw new OrderRefused("There is no such order.");
    const paid = order.paidAt !== null;
    if (order.status === "pending_payment") {
      await releaseStock(tx, order.id);
      await releaseRewards(tx, order.id);
    } else if ((TO_SHIP as readonly string[]).includes(order.status)) {
      const [parcel] = await tx
        .select({ id: s.shipments.id })
        .from(s.shipments)
        .where(
          and(
            eq(s.shipments.orderId, order.id),
            eq(s.shipments.isReturn, false),
            sql`${s.shipments.status} <> 'cancelled'`,
          ),
        );
      if (parcel)
        throw new OrderRefused(
          "A parcel is booked for this order. Cancel the parcel first, or handle it as a return once it arrives.",
        );
      const items = await tx
        .select({
          variantId: s.orderItems.variantId,
          quantity: s.orderItems.quantity,
        })
        .from(s.orderItems)
        .where(eq(s.orderItems.orderId, order.id));
      for (const item of items) {
        if (!item.variantId) continue;
        await tx
          .insert(s.inventory)
          .values({ variantId: item.variantId, locationCode: "main" })
          .onConflictDoNothing();
        await tx
          .update(s.inventory)
          .set({
            onHand: sql`${s.inventory.onHand} + ${item.quantity}`,
            updatedAt: sql`now()`,
          })
          .where(
            and(
              eq(s.inventory.variantId, item.variantId),
              eq(s.inventory.locationCode, "main"),
            ),
          );
        await tx.insert(s.inventoryMovements).values({
          variantId: item.variantId,
          locationCode: "main",
          onHandDelta: item.quantity,
          reason: "return",
          referenceType: "order",
          referenceId: order.id,
          actorUserId,
          note: "Order cancelled before it was sent",
        });
      }
    } else {
      throw new OrderRefused(
        `An order that is ${statusWords[order.status]?.toLowerCase() ?? order.status} cannot be cancelled.`,
      );
    }
    await tx
      .update(s.orders)
      .set({
        status: "cancelled",
        cancelledAt: sql`now()`,
        cancelReason: why,
        updatedAt: sql`now()`,
      })
      .where(eq(s.orders.id, order.id));
    return { wasPaid: paid, before: order.status };
  });
  await auditStaff(db, {
    action: "order.cancelled",
    actorUserId,
    entityType: "order",
    entityId: orderId,
    before: { status: outcome.before },
    after: { status: "cancelled", reason: why },
  });
  return { wasPaid: outcome.wasPaid };
}

export async function addOrderNote(
  db: Database,
  orderId: string,
  body: string,
  actorUserId: string,
): Promise<void> {
  const text = body.trim();
  if (!text) throw new OrderRefused("Write the note first.");
  if (text.length > 2000)
    throw new OrderRefused("Keep a note under 2000 characters.");
  await db
    .insert(s.orderNotes)
    .values({ orderId, authorUserId: actorUserId, body: text });
}

/**
 * Asks the payment provider about every unfinished payment of the order. Only the provider's answer
 * changes anything; a payment the provider confirms marks the order paid through the payment engine.
 */
export async function verifyPayments(
  db: Database,
  orderId: string,
  resolve: Resolver,
  onPaid: (orderId: string) => Promise<void>,
  actorUserId: string,
): Promise<string[]> {
  const open = await db
    .select({ id: s.payments.id, provider: s.payments.provider })
    .from(s.payments)
    .where(
      and(
        eq(s.payments.orderId, orderId),
        inArray(s.payments.status, ["created", "pending", "requires_action"]),
      ),
    );
  if (open.length === 0)
    throw new OrderRefused("This order has no unfinished payment to check.");
  const answers: string[] = [];
  for (const payment of open) {
    try {
      answers.push(
        `${payment.provider}: ${await refreshPayment(db, payment.id, resolve, { onPaid })}`,
      );
    } catch (error) {
      answers.push(
        `${payment.provider}: could not be asked (${error instanceof Error ? error.message.slice(0, 120) : "no answer"})`,
      );
    }
  }
  await auditStaff(db, {
    action: "order.payment_checked",
    actorUserId,
    entityType: "order",
    entityId: orderId,
    after: { answers },
  });
  return answers;
}
