import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import type { Locale } from "@/i18n/config";
import { auditStaff } from "@/lib/audit";

/*
 * Reviews. Only a customer whose order arrived can review its pieces, one review per order line,
 * and nothing shows in the shop until staff approve it. Changing a review sends it back for approval.
 * Ratings shown anywhere (pages, search results) come only from approved reviews.
 */

export type ReviewStatus = (typeof s.reviewStatuses)[number];

export const REVIEW_LIMITS = {
  title: 120,
  bodyMin: 10,
  body: 2000,
  name: 60,
} as const;

export class ReviewRefused extends Error {
  constructor(
    message: string,
    readonly field?: "rating" | "title" | "body" | "authorName",
  ) {
    super(message);
    this.name = "ReviewRefused";
  }
}

/** An order's pieces can be reviewed once it has arrived. */
export function orderArrived(order: { status: string }): boolean {
  return order.status === "delivered" || order.status === "completed";
}

export type ReviewDraft = {
  rating: number;
  title: string | null;
  body: string;
  authorName: string;
};

/** Checks a draft; the words for problems come from the caller (they are shown to shoppers). */
export function reviewProblem(
  draft: ReviewDraft,
): "rating" | "title" | "bodyShort" | "bodyLong" | "authorName" | null {
  if (!Number.isInteger(draft.rating) || draft.rating < 1 || draft.rating > 5)
    return "rating";
  if (draft.title && draft.title.length > REVIEW_LIMITS.title) return "title";
  if (draft.body.length < REVIEW_LIMITS.bodyMin) return "bodyShort";
  if (draft.body.length > REVIEW_LIMITS.body) return "bodyLong";
  if (!draft.authorName || draft.authorName.length > REVIEW_LIMITS.name)
    return "authorName";
  return null;
}

/** The reviews already written for an order's lines, by order line. */
export async function orderReviews(
  db: Database,
  orderItemIds: string[],
): Promise<
  Map<
    string,
    Pick<
      typeof s.reviews.$inferSelect,
      "id" | "rating" | "title" | "body" | "authorName" | "status"
    >
  >
> {
  if (orderItemIds.length === 0) return new Map();
  const rows = await db
    .select({
      id: s.reviews.id,
      orderItemId: s.reviews.orderItemId,
      rating: s.reviews.rating,
      title: s.reviews.title,
      body: s.reviews.body,
      authorName: s.reviews.authorName,
      status: s.reviews.status,
    })
    .from(s.reviews)
    .where(inArray(s.reviews.orderItemId, orderItemIds));
  return new Map(rows.map(({ orderItemId, ...rest }) => [orderItemId!, rest]));
}

/**
 * Writes or rewrites the review of one order line. The caller has checked who is asking; this
 * checks the line: its order arrived, and its piece still exists.
 */
export async function saveReview(
  db: Database,
  input: {
    orderId: string;
    orderItemId: string;
    userId: string | null;
    locale: Locale;
    draft: ReviewDraft;
  },
): Promise<{ id: string; created: boolean }> {
  if (reviewProblem(input.draft)) throw new ReviewRefused("Invalid review.");
  const [line] = await db
    .select({
      productId: s.orderItems.productId,
      status: s.orders.status,
    })
    .from(s.orderItems)
    .innerJoin(s.orders, eq(s.orders.id, s.orderItems.orderId))
    .where(
      and(
        eq(s.orderItems.id, input.orderItemId),
        eq(s.orderItems.orderId, input.orderId),
      ),
    );
  if (!line || !line.productId || !orderArrived(line))
    throw new ReviewRefused("This piece can't be reviewed.");
  const values = {
    rating: input.draft.rating,
    title: input.draft.title,
    body: input.draft.body,
    authorName: input.draft.authorName,
    locale: input.locale,
    status: "pending" as const,
    rejectionReason: null,
    moderatedByUserId: null,
    moderatedAt: null,
    updatedAt: new Date(),
  };
  const [row] = await db
    .insert(s.reviews)
    .values({
      ...values,
      productId: line.productId,
      orderItemId: input.orderItemId,
      userId: input.userId,
    })
    .onConflictDoUpdate({ target: s.reviews.orderItemId, set: values })
    .returning({
      id: s.reviews.id,
      created: sql<boolean>`(xmax = 0)`,
    });
  return { id: row!.id, created: Boolean(row!.created) };
}

/** Average and count of approved reviews for each piece asked about. */
export async function productRatings(
  db: Database,
  productIds: string[],
): Promise<Map<string, { average: number; count: number }>> {
  if (productIds.length === 0) return new Map();
  const rows = await db
    .select({
      productId: s.reviews.productId,
      average: sql<number>`avg(${s.reviews.rating})::float8`,
      count: sql<number>`count(*)::int`,
    })
    .from(s.reviews)
    .where(
      and(
        inArray(s.reviews.productId, productIds),
        eq(s.reviews.status, "approved"),
      ),
    )
    .groupBy(s.reviews.productId);
  return new Map(
    rows.map((row) => [
      row.productId,
      { average: Math.round(row.average * 10) / 10, count: row.count },
    ]),
  );
}

/** Approved reviews of one piece, newest first. */
export async function productReviews(
  db: Database,
  productId: string,
  limit = 50,
) {
  return db
    .select({
      id: s.reviews.id,
      rating: s.reviews.rating,
      title: s.reviews.title,
      body: s.reviews.body,
      authorName: s.reviews.authorName,
      locale: s.reviews.locale,
      createdAt: s.reviews.createdAt,
    })
    .from(s.reviews)
    .where(
      and(eq(s.reviews.productId, productId), eq(s.reviews.status, "approved")),
    )
    .orderBy(desc(s.reviews.createdAt))
    .limit(limit);
}

// ---------------------------------------------------------------- the panel

export const REVIEW_PAGE = 25;

export async function listReviews(
  db: Database,
  filter: { status: ReviewStatus; page?: number },
) {
  const page = Math.max(1, filter.page ?? 1);
  const where = eq(s.reviews.status, filter.status);
  const [rows, [count], counts] = await Promise.all([
    db
      .select({
        id: s.reviews.id,
        rating: s.reviews.rating,
        title: s.reviews.title,
        body: s.reviews.body,
        authorName: s.reviews.authorName,
        locale: s.reviews.locale,
        status: s.reviews.status,
        rejectionReason: s.reviews.rejectionReason,
        createdAt: s.reviews.createdAt,
        moderatedAt: s.reviews.moderatedAt,
        productId: s.reviews.productId,
        productTitle: s.productTranslations.title,
        userId: s.reviews.userId,
        orderId: s.orderItems.orderId,
        orderNumber: s.orders.number,
      })
      .from(s.reviews)
      .leftJoin(
        s.productTranslations,
        and(
          eq(s.productTranslations.productId, s.reviews.productId),
          eq(s.productTranslations.locale, "en"),
        ),
      )
      .leftJoin(s.orderItems, eq(s.orderItems.id, s.reviews.orderItemId))
      .leftJoin(s.orders, eq(s.orders.id, s.orderItems.orderId))
      .where(where)
      .orderBy(
        filter.status === "pending"
          ? s.reviews.updatedAt
          : desc(s.reviews.updatedAt),
      )
      .limit(REVIEW_PAGE)
      .offset((page - 1) * REVIEW_PAGE),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(s.reviews)
      .where(where),
    db
      .select({ status: s.reviews.status, n: sql<number>`count(*)::int` })
      .from(s.reviews)
      .groupBy(s.reviews.status),
  ]);
  const byStatus = Object.fromEntries(counts.map((c) => [c.status, c.n]));
  return {
    rows,
    total: count?.n ?? 0,
    page,
    counts: {
      pending: byStatus.pending ?? 0,
      approved: byStatus.approved ?? 0,
      rejected: byStatus.rejected ?? 0,
    },
  };
}

export async function pendingReviewCount(db: Database): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.reviews)
    .where(eq(s.reviews.status, "pending"));
  return row?.n ?? 0;
}

/** Approve or reject (a published review can also be taken down: rejected with a reason). */
export async function moderateReview(
  db: Database,
  input: {
    reviewId: string;
    decision: "approved" | "rejected";
    reason: string | null;
    staffId: string;
  },
): Promise<void> {
  if (input.decision === "rejected" && !input.reason)
    throw new ReviewRefused("Say why, for the record.");
  await db.transaction(async (tx) => {
    const [before] = await tx
      .select({ status: s.reviews.status })
      .from(s.reviews)
      .where(eq(s.reviews.id, input.reviewId))
      .for("update");
    if (!before) throw new ReviewRefused("This review no longer exists.");
    await tx
      .update(s.reviews)
      .set({
        status: input.decision,
        rejectionReason: input.decision === "rejected" ? input.reason : null,
        moderatedByUserId: input.staffId,
        moderatedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(s.reviews.id, input.reviewId));
    await auditStaff(tx, {
      action: `review.${input.decision}`,
      actorUserId: input.staffId,
      entityType: "review",
      entityId: input.reviewId,
      before: { status: before.status },
      after: { status: input.decision, reason: input.reason },
    });
  });
}
