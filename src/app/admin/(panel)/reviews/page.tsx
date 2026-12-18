import type { Metadata } from "next";
import Link from "next/link";
import {
  approveReviewAction,
  rejectReviewAction,
} from "@/app/admin/actions/reviews";
import { AdminForm, Input } from "@/components/admin/forms";
import {
  Empty,
  NoAccess,
  PageHeader,
  Pagination,
  Pill,
  dateTime,
} from "@/components/admin/ui";
import { getDb } from "@/db";
import {
  REVIEW_PAGE,
  listReviews,
  type ReviewStatus,
} from "@/lib/reviews/core";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Reviews" };

const tabs: Array<[ReviewStatus, string]> = [
  ["pending", "Waiting"],
  ["approved", "Published"],
  ["rejected", "Not published"],
];

const languages: Record<string, string> = {
  en: "English",
  ar: "Arabic",
  he: "Hebrew",
};

export default async function ReviewsPage({
  searchParams,
}: PageProps<"/admin/reviews">) {
  const member = await requireStaff();
  if (!can(member, "reviews.moderate")) return <NoAccess what="reviews" />;
  const query = await searchParams;
  const status: ReviewStatus =
    query.status === "approved" || query.status === "rejected"
      ? query.status
      : "pending";
  const page = Number(typeof query.page === "string" ? query.page : 1) || 1;
  const list = await listReviews(await getDb(), { status, page });
  const pages = Math.max(1, Math.ceil(list.total / REVIEW_PAGE));
  const href = (s: ReviewStatus, n = 1) => {
    const params = new URLSearchParams();
    if (s !== "pending") params.set("status", s);
    if (n > 1) params.set("page", String(n));
    const text = params.toString();
    return text ? `/admin/reviews?${text}` : "/admin/reviews";
  };
  return (
    <>
      <PageHeader
        title="Reviews"
        description="Customers can review a piece once their order has arrived. Nothing shows in the shop until it is published here. If a customer changes a review, it comes back here to be read again."
      />
      <nav aria-label="Review lists" className="flex flex-wrap gap-2">
        {tabs.map(([key, label]) => (
          <Link
            key={key}
            href={href(key)}
            aria-current={key === status ? "page" : undefined}
            className={
              key === status
                ? "rounded-full bg-onyx px-4 py-1.5 text-sm text-ivory"
                : "rounded-full border border-stroke px-4 py-1.5 text-sm text-onyx hover:border-onyx"
            }
          >
            {label} ({list.counts[key]})
          </Link>
        ))}
      </nav>
      {list.rows.length === 0 ? (
        <Empty>
          {status === "pending"
            ? "No reviews are waiting."
            : "None in this list."}
        </Empty>
      ) : (
        <ul className="flex flex-col gap-4">
          {list.rows.map((review) => (
            <li
              key={review.id}
              className="flex flex-col gap-3 rounded-[var(--radius-control)] border border-line bg-ivory p-5"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <Link
                  href={`/admin/products/${review.productId}`}
                  className="font-medium text-onyx underline decoration-line underline-offset-4 hover:decoration-gold-ink"
                >
                  {review.productTitle ?? "Piece"}
                </Link>
                <span className="text-sm text-taupe">
                  {dateTime.format(review.createdAt)}
                </span>
              </div>
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <span
                  aria-label={`${review.rating} of 5 stars`}
                  className="tracking-wider text-gold-ink"
                >
                  {"★".repeat(review.rating)}
                  <span className="text-line">
                    {"★".repeat(5 - review.rating)}
                  </span>
                </span>
                <span className="text-taupe">
                  {languages[review.locale] ?? review.locale}
                </span>
                {review.orderId && (
                  <Link
                    href={`/admin/orders/${review.orderId}`}
                    className="text-taupe underline decoration-line underline-offset-4 hover:text-onyx"
                  >
                    Order {review.orderNumber}
                  </Link>
                )}
                {review.userId && (
                  <Link
                    href={`/admin/customers/${review.userId}`}
                    className="text-taupe underline decoration-line underline-offset-4 hover:text-onyx"
                  >
                    Customer
                  </Link>
                )}
              </p>
              {review.title && (
                <p dir="auto" className="font-medium text-onyx">
                  {review.title}
                </p>
              )}
              <p
                dir="auto"
                className="max-w-[70ch] whitespace-pre-line text-[0.9375rem] leading-relaxed text-onyx/85"
              >
                {review.body}
              </p>
              <p className="text-sm text-taupe">
                Shown as <span dir="auto">{review.authorName}</span>
              </p>
              {review.status === "rejected" && review.rejectionReason && (
                <p className="text-sm">
                  <Pill tone="garnet">Not published</Pill>{" "}
                  <span className="text-taupe">{review.rejectionReason}</span>
                </p>
              )}
              <div className="flex flex-wrap items-end gap-4 border-t border-line pt-4">
                {review.status !== "approved" && (
                  <AdminForm
                    action={approveReviewAction.bind(null, review.id)}
                    submit="Publish"
                    inline
                  />
                )}
                {review.status !== "rejected" && (
                  <AdminForm
                    action={rejectReviewAction.bind(null, review.id)}
                    submit={
                      review.status === "approved"
                        ? "Take it down"
                        : "Don't publish"
                    }
                    variant="outline"
                    className="flex flex-wrap items-end gap-3"
                  >
                    <Input
                      label="Why (kept for the record)"
                      name="reason"
                      maxLength={300}
                      className="min-w-64"
                    />
                  </AdminForm>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <Pagination
        page={list.page}
        pages={pages}
        href={(n) => href(status, n)}
      />
    </>
  );
}
