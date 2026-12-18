CREATE TABLE "invoice_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"refund_id" uuid,
	"kind" text NOT NULL,
	"provider" text NOT NULL,
	"environment" text NOT NULL,
	"status" text DEFAULT 'issuing' NOT NULL,
	"provider_document_id" text,
	"document_type" smallint,
	"number" text,
	"lang" text NOT NULL,
	"currency_code" char(3) NOT NULL,
	"amount_minor" integer NOT NULL,
	"tax_minor" integer DEFAULT 0 NOT NULL,
	"links" jsonb,
	"error" text,
	"issued_at" timestamp with time zone,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_documents_kind_check" CHECK ("kind" IN ('invoice', 'credit_note')),
	CONSTRAINT "invoice_documents_status_check" CHECK ("status" IN ('issuing', 'issued', 'failed', 'unknown')),
	CONSTRAINT "invoice_documents_provider_check" CHECK ("provider" IN ('morning')),
	CONSTRAINT "invoice_documents_environment_check" CHECK ("environment" IN ('test', 'live')),
	CONSTRAINT "invoice_documents_lang_check" CHECK ("lang" IN ('he', 'en')),
	CONSTRAINT "invoice_documents_amounts_nonnegative" CHECK (amount_minor >= 0 AND tax_minor >= 0),
	CONSTRAINT "invoice_documents_credit_has_refund" CHECK ((kind = 'credit_note') = (refund_id IS NOT NULL)),
	CONSTRAINT "invoice_documents_issued_complete" CHECK (status <> 'issued' OR (provider_document_id IS NOT NULL AND number IS NOT NULL AND issued_at IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "store_pages" (
	"kind" text NOT NULL,
	"locale" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"published_at" timestamp with time zone,
	"updated_by_user_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_pages_kind_locale_pk" PRIMARY KEY("kind","locale"),
	CONSTRAINT "store_pages_kind_check" CHECK ("kind" IN ('terms', 'privacy', 'shipping', 'returns', 'cookies')),
	CONSTRAINT "store_pages_locale_check" CHECK ("locale" IN ('en', 'ar', 'he')),
	CONSTRAINT "store_pages_lengths" CHECK (char_length(title) BETWEEN 1 AND 120 AND char_length(body) BETWEEN 1 AND 60000)
);
--> statement-breakpoint
ALTER TABLE "invoice_documents" ADD CONSTRAINT "invoice_documents_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_documents" ADD CONSTRAINT "invoice_documents_refund_id_refunds_id_fk" FOREIGN KEY ("refund_id") REFERENCES "public"."refunds"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_documents" ADD CONSTRAINT "invoice_documents_currency_code_currencies_code_fk" FOREIGN KEY ("currency_code") REFERENCES "public"."currencies"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_documents" ADD CONSTRAINT "invoice_documents_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_pages" ADD CONSTRAINT "store_pages_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invoice_documents_order_idx" ON "invoice_documents" USING btree ("order_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_documents_order_invoice_key" ON "invoice_documents" USING btree ("order_id") WHERE kind = 'invoice' AND status <> 'failed';--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_documents_refund_key" ON "invoice_documents" USING btree ("refund_id") WHERE refund_id IS NOT NULL AND status <> 'failed';--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_documents_provider_key" ON "invoice_documents" USING btree ("provider","environment","provider_document_id");--> statement-breakpoint
-- A tax document, once issued (or once its attempt failed), is a record: it cannot be edited or
-- removed. Only an attempt still waiting for the invoicing service's answer can be completed.
CREATE OR REPLACE FUNCTION invoice_documents_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'invoice_documents rows cannot be deleted';
  END IF;
  IF OLD.status IN ('issued', 'failed') THEN
    RAISE EXCEPTION 'issued invoice documents cannot be changed';
  END IF;
  IF NEW.order_id <> OLD.order_id OR NEW.kind <> OLD.kind
     OR NEW.refund_id IS DISTINCT FROM OLD.refund_id
     OR NEW.environment <> OLD.environment OR NEW.provider <> OLD.provider
     OR NEW.amount_minor <> OLD.amount_minor OR NEW.currency_code <> OLD.currency_code THEN
    RAISE EXCEPTION 'an invoice attempt keeps its order, kind, amount and mode';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER invoice_documents_guard
  BEFORE UPDATE OR DELETE ON invoice_documents
  FOR EACH ROW EXECUTE FUNCTION invoice_documents_guard();
