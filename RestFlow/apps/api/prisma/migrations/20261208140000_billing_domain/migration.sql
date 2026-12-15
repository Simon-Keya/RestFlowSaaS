BEGIN;

DO $$ BEGIN
  CREATE TYPE "SubscriptionStatus" AS ENUM ('TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELLED', 'INCOMPLETE');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS billing_plans (
  id           TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  code         TEXT NOT NULL UNIQUE,
  name         TEXT NOT NULL,
  description  TEXT,
  amount_cents INT NOT NULL,
  currency     TEXT NOT NULL DEFAULT 'KES',
  interval     TEXT NOT NULL DEFAULT 'month',
  entitlements JSONB,
  is_active    BOOLEAN NOT NULL DEFAULT true,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tenant_subscriptions (
  id                     TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  tenant_id              TEXT NOT NULL UNIQUE,
  plan_id                TEXT NOT NULL REFERENCES billing_plans(id),
  status                 "SubscriptionStatus" NOT NULL DEFAULT 'TRIALING',
  stripe_customer_id     TEXT,
  stripe_subscription_id TEXT,
  current_period_start   TIMESTAMPTZ,
  current_period_end     TIMESTAMPTZ,
  cancel_at_period_end   BOOLEAN NOT NULL DEFAULT false,
  trial_ends_at          TIMESTAMPTZ,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS tenant_subscriptions_status_idx ON tenant_subscriptions(status);

CREATE TABLE IF NOT EXISTS billing_invoices (
  id              TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  subscription_id TEXT NOT NULL REFERENCES tenant_subscriptions(id) ON DELETE CASCADE,
  tenant_id       TEXT NOT NULL,
  amount_cents    INT NOT NULL,
  currency        TEXT NOT NULL DEFAULT 'KES',
  status          TEXT NOT NULL,
  provider_ref    TEXT,
  period_start    TIMESTAMPTZ,
  period_end      TIMESTAMPTZ,
  paid_at         TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS billing_invoices_tenant_status_idx ON billing_invoices(tenant_id, status);

INSERT INTO billing_plans (id, code, name, description, amount_cents, currency, interval, entitlements)
VALUES (
  'plan_standard',
  'restflow_standard',
  'RestFlow Standard',
  'Per-tenant monthly subscription',
  0,
  'KES',
  'month',
  '{"shops": 10, "users": 50, "pos": true}'::jsonb
) ON CONFLICT (code) DO NOTHING;

-- RLS on subscription tables
ALTER TABLE tenant_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_subscriptions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_subscriptions_isolation ON tenant_subscriptions;
CREATE POLICY tenant_subscriptions_isolation ON tenant_subscriptions
  FOR ALL USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE billing_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_invoices FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS billing_invoices_isolation ON billing_invoices;
CREATE POLICY billing_invoices_isolation ON billing_invoices
  FOR ALL USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

-- Plans are global reference (readable by authenticated app role without tenant setting)
ALTER TABLE billing_plans ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS billing_plans_read ON billing_plans;
CREATE POLICY billing_plans_read ON billing_plans FOR SELECT USING (is_active = true);

COMMIT;
