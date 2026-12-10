BEGIN;

CREATE TABLE IF NOT EXISTS "FinishedGoodBatch" (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  shop_id TEXT NOT NULL,
  item_id TEXT NOT NULL REFERENCES "Item"(item_id),
  batch_number TEXT NOT NULL,
  qty_received DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (qty_received >= 0),
  qty_remaining DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (qty_remaining >= 0),
  unit_cost NUMERIC(18,6) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  expiry_date TIMESTAMPTZ,
  source_event_id TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT finished_good_batch_shop_item_batch_key UNIQUE (shop_id, item_id, batch_number)
);
CREATE INDEX IF NOT EXISTS finished_good_batch_fefo_idx
  ON "FinishedGoodBatch" (shop_id, item_id, expiry_date, created_at)
  WHERE qty_remaining > 0;

-- Deliberately dormant until the controlled RLS activation migration.
DROP POLICY IF EXISTS finished_good_batch_tenant_isolation ON "FinishedGoodBatch";
CREATE POLICY finished_good_batch_tenant_isolation ON "FinishedGoodBatch"
  FOR ALL USING (shop_id = NULLIF(current_setting('app.shop_id', true), ''))
  WITH CHECK (shop_id = NULLIF(current_setting('app.shop_id', true), ''));

COMMIT;
