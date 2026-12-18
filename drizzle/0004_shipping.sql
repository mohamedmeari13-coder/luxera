CREATE TABLE "order_access_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"purpose" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shipment_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shipment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"content_type" text NOT NULL,
	"data" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shipment_documents_kind_check" CHECK ("kind" IN ('label', 'customs_invoice')),
	CONSTRAINT "shipment_documents_content_type_check" CHECK (content_type IN ('application/pdf', 'image/gif', 'image/png', 'application/zpl'))
);
--> statement-breakpoint
CREATE TABLE "shipping_quotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"method_id" uuid NOT NULL,
	"carrier_code" text NOT NULL,
	"environment" text NOT NULL,
	"request_hash" text NOT NULL,
	"service" text NOT NULL,
	"service_name" text,
	"carrier_currency" char(3) NOT NULL,
	"carrier_amount_minor" integer NOT NULL,
	"currency_code" char(3) NOT NULL,
	"amount_minor" integer NOT NULL,
	"exchange_rate" numeric(20, 10),
	"estimate_from" date,
	"estimate_to" date,
	"transit_days" smallint,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shipping_quotes_environment_check" CHECK ("environment" IN ('test', 'live')),
	CONSTRAINT "shipping_quotes_amounts_nonnegative" CHECK (amount_minor >= 0 AND carrier_amount_minor >= 0)
);
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "shipped_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "delivered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "booked_via" text DEFAULT 'api' NOT NULL;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "service_name" text;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "status_detail" text;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "last_tracked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "order_access_links" ADD CONSTRAINT "order_access_links_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipment_documents" ADD CONSTRAINT "shipment_documents_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipping_quotes" ADD CONSTRAINT "shipping_quotes_method_id_shipping_methods_id_fk" FOREIGN KEY ("method_id") REFERENCES "public"."shipping_methods"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipping_quotes" ADD CONSTRAINT "shipping_quotes_currency_code_currencies_code_fk" FOREIGN KEY ("currency_code") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_access_links_order_idx" ON "order_access_links" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "order_access_links_token_key" ON "order_access_links" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "shipment_documents_shipment_idx" ON "shipment_documents" USING btree ("shipment_id");--> statement-breakpoint
CREATE INDEX "shipping_quotes_lookup_idx" ON "shipping_quotes" USING btree ("method_id","request_hash","expires_at");--> statement-breakpoint
CREATE INDEX "shipments_tracking_queue_idx" ON "shipments" USING btree ("last_tracked_at") WHERE status NOT IN ('delivered', 'cancelled', 'returned_to_sender') AND tracking_number IS NOT NULL;--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_booked_via_check" CHECK ("booked_via" IN ('api', 'manual'));--> statement-breakpoint
-- An order leaves the store only after its payment is confirmed: a parcel to the customer (not a
-- return coming back) needs an order that is paid (or partly refunded) and not cancelled or expired.
CREATE FUNCTION shipments_need_paid_order() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT NEW.is_return AND NOT EXISTS (
    SELECT 1 FROM orders
    WHERE id = NEW.order_id
      AND payment_status IN ('paid', 'partially_refunded')
      AND status NOT IN ('pending_payment', 'cancelled', 'payment_failed', 'expired')
  ) THEN
    RAISE EXCEPTION 'order % is not paid, so nothing can be shipped for it', NEW.order_id;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER shipments_need_paid_order
  BEFORE INSERT ON shipments
  FOR EACH ROW EXECUTE FUNCTION shipments_need_paid_order();
