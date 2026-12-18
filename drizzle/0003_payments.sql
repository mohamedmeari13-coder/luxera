ALTER TABLE "orders" ALTER COLUMN "base_total_minor" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "exchange_rate" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "exchange_rate" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "cart_id" uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "access_token_hash" text;--> statement-breakpoint
ALTER TABLE "payment_providers" ADD COLUMN "settings" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "provider_data" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "callback_key_hash" text;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_cart_id_carts_id_fk" FOREIGN KEY ("cart_id") REFERENCES "public"."carts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "orders_cart_idx" ON "orders" USING btree ("cart_id");--> statement-breakpoint
CREATE INDEX "orders_payment_expiry_idx" ON "orders" USING btree ("payment_expires_at") WHERE status = 'pending_payment';--> statement-breakpoint
CREATE INDEX "payments_status_idx" ON "payments" USING btree ("status","created_at");--> statement-breakpoint
-- Hand-written: an order can only become "paid" when a captured payment of exactly its total, in
-- its currency, is on record. Code that forgets to verify a payment cannot mark an order paid.
CREATE FUNCTION orders_paid_needs_captured_payment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.payment_status = 'paid'
     AND (TG_OP = 'INSERT' OR OLD.payment_status IS DISTINCT FROM 'paid') THEN
    IF NOT EXISTS (
      SELECT 1 FROM payments p
       WHERE p.order_id = NEW.id
         AND p.status IN ('captured', 'partially_refunded', 'refunded')
         AND p.captured_minor = NEW.total_minor
         AND p.currency_code = NEW.currency_code
    ) THEN
      RAISE EXCEPTION 'order % cannot be marked paid without a captured payment of its total', NEW.number;
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER orders_paid_needs_captured_payment
  BEFORE INSERT OR UPDATE OF payment_status ON orders
  FOR EACH ROW EXECUTE FUNCTION orders_paid_needs_captured_payment();
