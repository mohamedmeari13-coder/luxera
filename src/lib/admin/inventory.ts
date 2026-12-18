import { and, asc, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { auditStaff } from "@/lib/audit";
import { CatalogRefused } from "./products";

/*
 * Stock as staff change it. Every change is a movement with its reason and who made it, and the
 * stock row is updated in the same transaction, locked while it changes, so two people adjusting the
 * same piece at once cannot lose a change. Pieces held for unpaid orders cannot be taken away.
 */

export const adjustReasons = [
  "receive",
  "adjustment",
  "damage",
  "return",
] as const;
export type AdjustReason = (typeof adjustReasons)[number];
export const reasonLabels: Record<string, string> = {
  receive: "Received",
  adjustment: "Count corrected",
  damage: "Damaged or lost",
  return: "Returned by a customer",
  sale: "Sold",
  reserve: "Held for an order",
  release: "Hold released",
  transfer: "Moved",
};

export type StockRow = {
  variantId: string;
  productId: string;
  title: string;
  sku: string;
  options: string;
  productStatus: string;
  isActive: boolean;
  onHand: number;
  reserved: number;
  threshold: number;
};

export const STOCK_PAGE = 30;

export async function stockList(
  db: Database,
  filter: { q?: string; view?: "all" | "low" | "out"; page?: number },
): Promise<{ rows: StockRow[]; total: number; pages: number }> {
  const onHand = sql<number>`coalesce(sum(${s.inventory.onHand}), 0)::int`;
  const reserved = sql<number>`coalesce(sum(${s.inventory.reserved}), 0)::int`;
  const conditions: SQL[] = [];
  const q = filter.q?.trim();
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conditions.push(
      or(
        ilike(s.productVariants.sku, like),
        ilike(s.products.sku, like),
        ilike(s.productVariants.barcode, like),
        ilike(s.productTranslations.title, like),
      )!,
    );
  }
  const having =
    filter.view === "out"
      ? sql`${onHand} - ${reserved} <= 0`
      : filter.view === "low"
        ? sql`${onHand} - ${reserved} <= ${s.products.lowStockThreshold}`
        : undefined;
  const base = db
    .select({
      variantId: sql<string>`${s.productVariants.id}`.as("variant_id"),
      productId: sql<string>`${s.products.id}`.as("product_id"),
      title:
        sql<string>`coalesce(${s.productTranslations.title}, ${s.products.sku})`.as(
          "title",
        ),
      sku: s.productVariants.sku,
      productStatus: s.products.status,
      isActive: s.productVariants.isActive,
      onHand: onHand.as("on_hand"),
      reserved: reserved.as("reserved"),
      threshold: s.products.lowStockThreshold,
      options:
        sql<string>`coalesce((SELECT string_agg(av.name->>'en', ', ' ORDER BY a.sort) FROM ${s.variantAttributeValues} vav JOIN ${s.attributeValues} av ON av.id = vav.attribute_value_id JOIN ${s.attributes} a ON a.id = av.attribute_id WHERE vav.variant_id = "product_variants"."id"), '')`.as(
          "options",
        ),
    })
    .from(s.productVariants)
    .innerJoin(s.products, eq(s.products.id, s.productVariants.productId))
    .leftJoin(
      s.productTranslations,
      and(
        eq(s.productTranslations.productId, s.products.id),
        eq(s.productTranslations.locale, "en"),
      ),
    )
    .leftJoin(s.inventory, eq(s.inventory.variantId, s.productVariants.id))
    .where(conditions.length ? and(...conditions) : undefined)
    .groupBy(s.productVariants.id, s.products.id, s.productTranslations.title)
    .having(having)
    .as("stock");
  const [count] = await db.select({ n: sql<number>`count(*)::int` }).from(base);
  const total = count?.n ?? 0;
  const pages = Math.max(1, Math.ceil(total / STOCK_PAGE));
  const page = Math.min(Math.max(1, filter.page ?? 1), pages);
  const rows = await db
    .select()
    .from(base)
    .orderBy(
      filter.view === "all" || !filter.view
        ? asc(base.title)
        : sql`${base.onHand} - ${base.reserved}`,
      asc(base.sku),
    )
    .limit(STOCK_PAGE)
    .offset((page - 1) * STOCK_PAGE);
  return { rows, total, pages };
}

/**
 * Changes the pieces on hand at a location: add some (received, returned), take some away (damaged,
 * count corrected) or set the counted number. Returns the new number on hand.
 */
export async function adjustStock(
  db: Database,
  input: {
    variantId: string;
    locationCode?: string;
    mode: "add" | "remove" | "set";
    quantity: number;
    reason: AdjustReason;
    note: string;
  },
  actorUserId: string,
): Promise<number> {
  const location = input.locationCode ?? "main";
  if (!adjustReasons.includes(input.reason))
    throw new CatalogRefused("Choose why the stock changes.");
  if (
    !Number.isInteger(input.quantity) ||
    input.quantity < 0 ||
    input.quantity > 100_000
  )
    throw new CatalogRefused(
      "The number of pieces is a whole number, 0 or more.",
    );
  if (input.mode !== "set" && input.quantity === 0)
    throw new CatalogRefused("Enter how many pieces to add or take away.");
  const note = input.note.trim().slice(0, 300);
  if (input.reason === "adjustment" && !note)
    throw new CatalogRefused(
      "Say briefly why the count was corrected, for the record.",
    );
  const outcome = await db.transaction(async (tx) => {
    const [variant] = await tx
      .select({ id: s.productVariants.id, sku: s.productVariants.sku })
      .from(s.productVariants)
      .where(eq(s.productVariants.id, input.variantId));
    if (!variant) throw new CatalogRefused("This variant no longer exists.");
    await tx
      .insert(s.inventory)
      .values({ variantId: input.variantId, locationCode: location })
      .onConflictDoNothing();
    const [row] = await tx
      .select()
      .from(s.inventory)
      .where(
        and(
          eq(s.inventory.variantId, input.variantId),
          eq(s.inventory.locationCode, location),
        ),
      )
      .for("update");
    const before = row!.onHand;
    const after =
      input.mode === "add"
        ? before + input.quantity
        : input.mode === "remove"
          ? before - input.quantity
          : input.quantity;
    if (after < 0)
      throw new CatalogRefused(
        `Only ${before} ${before === 1 ? "piece is" : "pieces are"} on hand.`,
      );
    if (after < row!.reserved)
      throw new CatalogRefused(
        `${row!.reserved} ${row!.reserved === 1 ? "piece is" : "pieces are"} held for unpaid orders, so at least that many must stay on hand.`,
      );
    if (after === before) return { before, after, sku: variant.sku };
    await tx
      .update(s.inventory)
      .set({ onHand: after, updatedAt: sql`now()` })
      .where(
        and(
          eq(s.inventory.variantId, input.variantId),
          eq(s.inventory.locationCode, location),
        ),
      );
    await tx.insert(s.inventoryMovements).values({
      variantId: input.variantId,
      locationCode: location,
      onHandDelta: after - before,
      reason: input.reason,
      actorUserId,
      note: note || null,
      referenceType: "staff",
    });
    return { before, after, sku: variant.sku };
  });
  if (outcome.after !== outcome.before)
    await auditStaff(db, {
      action: "inventory.adjusted",
      actorUserId,
      entityType: "variant",
      entityId: input.variantId,
      before: { onHand: outcome.before },
      after: {
        onHand: outcome.after,
        reason: input.reason,
        note: note || undefined,
      },
    });
  return outcome.after;
}

export async function stockHistory(
  db: Database,
  variantId: string,
  limit = 100,
) {
  return db
    .select({
      id: s.inventoryMovements.id,
      locationCode: s.inventoryMovements.locationCode,
      onHandDelta: s.inventoryMovements.onHandDelta,
      reservedDelta: s.inventoryMovements.reservedDelta,
      reason: s.inventoryMovements.reason,
      referenceType: s.inventoryMovements.referenceType,
      referenceId: s.inventoryMovements.referenceId,
      note: s.inventoryMovements.note,
      createdAt: s.inventoryMovements.createdAt,
      actor: s.adminUsers.displayName,
      orderNumber: s.orders.number,
    })
    .from(s.inventoryMovements)
    .leftJoin(
      s.adminUsers,
      eq(s.adminUsers.userId, s.inventoryMovements.actorUserId),
    )
    .leftJoin(
      s.orders,
      and(
        eq(s.inventoryMovements.referenceType, "order"),
        sql`${s.orders.id}::text = ${s.inventoryMovements.referenceId}`,
      ),
    )
    .where(eq(s.inventoryMovements.variantId, variantId))
    .orderBy(desc(s.inventoryMovements.createdAt))
    .limit(limit);
}
