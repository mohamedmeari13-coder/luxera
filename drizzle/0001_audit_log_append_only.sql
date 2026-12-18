-- Audit rows are evidence: once written they cannot be edited, by the app or by anyone with the
-- app's database role. The retention job may still delete rows past their retention period.
CREATE OR REPLACE FUNCTION audit_logs_reject_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs rows cannot be changed';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER audit_logs_no_update
  BEFORE UPDATE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_reject_update();
--> statement-breakpoint
-- The same for the payment trail: a payment's history is appended to, never rewritten or removed.
CREATE OR REPLACE FUNCTION payment_events_reject_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'payment_events rows cannot be changed or deleted';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER payment_events_append_only
  BEFORE UPDATE OR DELETE ON payment_events
  FOR EACH ROW EXECUTE FUNCTION payment_events_reject_change();
