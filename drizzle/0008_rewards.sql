CREATE TABLE "loyalty_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"points" integer NOT NULL,
	"reason" text NOT NULL,
	"order_id" uuid,
	"note" text,
	"dedupe_key" text,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "loyalty_entries_reason_check" CHECK ("reason" IN ('order_earned', 'order_spent', 'spend_returned', 'refund_reversed', 'referral_reward', 'referral_welcome', 'staff_adjustment')),
	CONSTRAINT "loyalty_entries_points_nonzero" CHECK (points <> 0)
);
--> statement-breakpoint
ALTER TABLE "carts" ADD COLUMN "points_to_use" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "shipping_discount_minor" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "points_used" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "points_value_minor" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "loyalty_entries" ADD CONSTRAINT "loyalty_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loyalty_entries" ADD CONSTRAINT "loyalty_entries_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loyalty_entries" ADD CONSTRAINT "loyalty_entries_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "loyalty_entries_user_idx" ON "loyalty_entries" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "loyalty_entries_dedupe_key" ON "loyalty_entries" USING btree ("dedupe_key");--> statement-breakpoint
ALTER TABLE "carts" ADD CONSTRAINT "carts_points_nonnegative" CHECK (points_to_use >= 0);--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_rewards_nonnegative" CHECK (shipping_discount_minor >= 0 AND points_used >= 0 AND points_value_minor >= 0 AND points_value_minor <= discount_minor AND discount_minor <= subtotal_minor);