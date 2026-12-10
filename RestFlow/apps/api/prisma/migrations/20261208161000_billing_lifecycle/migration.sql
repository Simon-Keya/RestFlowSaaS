-- Durable billing lifecycle, payment allocation, and provider webhook inbox.
ALTER TABLE tenant_subscriptions
  ADD COLUMN IF NOT EXISTS next_invoice_at timestamptz,
  ADD COLUMN IF NOT EXISTS grace_ends_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;

ALTER TABLE billing_invoices
  ADD COLUMN IF NOT EXISTS stripe_invoice_id text,
  ADD COLUMN IF NOT EXISTS invoice_number text,
  ADD COLUMN IF NOT EXISTS due_at timestamptz,
  ADD COLUMN IF NOT EXISTS attempt_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_attempt_at timestamptz;

-- Backfill stable invoice numbers before enforcing uniqueness.
UPDATE billing_invoices
SET invoice_number = 'RF-' || upper(substr(replace(id, '-', ''), 1, 12))
WHERE invoice_number IS NULL OR btrim(invoice_number) = '';
ALTER TABLE billing_invoices ALTER COLUMN invoice_number SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS billing_invoices_invoice_number_key ON billing_invoices(invoice_number);
CREATE UNIQUE INDEX IF NOT EXISTS billing_invoices_stripe_invoice_id_key ON billing_invoices(stripe_invoice_id);

CREATE TABLE IF NOT EXISTS billing_payment_allocations (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  invoice_id text NOT NULL REFERENCES billing_invoices(id) ON DELETE RESTRICT,
  provider text NOT NULL,
  provider_ref text NOT NULL,
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  currency text NOT NULL,
  status text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('pending','confirmed','failed','reversed')),
  received_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(provider, provider_ref)
);
CREATE INDEX IF NOT EXISTS billing_payment_allocations_tenant_invoice_idx ON billing_payment_allocations(tenant_id, invoice_id);

CREATE TABLE IF NOT EXISTS billing_webhook_events (
  id text PRIMARY KEY,
  provider text NOT NULL,
  provider_event_id text NOT NULL,
  event_type text NOT NULL,
  tenant_id text REFERENCES tenants(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'received' CHECK (status IN ('received','processing','processed','failed','ignored')),
  payload jsonb NOT NULL,
  failure_reason text,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  UNIQUE(provider, provider_event_id)
);
CREATE INDEX IF NOT EXISTS billing_webhook_events_status_received_idx ON billing_webhook_events(status, received_at);
CREATE INDEX IF NOT EXISTS billing_webhook_events_tenant_received_idx ON billing_webhook_events(tenant_id, received_at);

-- Policies are authored but intentionally dormant until the global tenant
-- transaction adoption and non-owner role tests are complete.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname=current_schema() AND tablename='billing_payment_allocations' AND policyname='tenant_isolation_billing_payment_allocations') THEN
    CREATE POLICY tenant_isolation_billing_payment_allocations ON billing_payment_allocations
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname=current_schema() AND tablename='billing_webhook_events' AND policyname='tenant_isolation_billing_webhook_events') THEN
    CREATE POLICY tenant_isolation_billing_webhook_events ON billing_webhook_events
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
  END IF;
END $$;
