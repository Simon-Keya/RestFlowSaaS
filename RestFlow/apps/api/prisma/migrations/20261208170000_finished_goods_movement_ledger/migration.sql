BEGIN;

CREATE TABLE IF NOT EXISTS "FinishedGoodMovement" (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  shop_id TEXT NOT NULL,
  batch_id TEXT NOT NULL REFERENCES "FinishedGoodBatch"(id) ON DELETE RESTRICT,
  item_id TEXT NOT NULL REFERENCES "Item"(item_id) ON DELETE RESTRICT,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('RECEIPT','ADJUSTMENT','WASTE','SALE')),
  quantity DOUBLE PRECISION NOT NULL CHECK (quantity <> 0),
  CONSTRAINT finished_good_movement_direction_check CHECK ((movement_type = 'RECEIPT' AND quantity > 0) OR (movement_type IN ('WASTE','SALE') AND quantity < 0) OR movement_type = 'ADJUSTMENT'),
  unit_cost NUMERIC(18,6) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  reference_type TEXT NOT NULL,
  reference_id TEXT NOT NULL,
  user_id TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS finished_good_movement_shop_item_created_idx
  ON "FinishedGoodMovement" (shop_id, item_id, created_at DESC);
CREATE INDEX IF NOT EXISTS finished_good_movement_batch_created_idx
  ON "FinishedGoodMovement" (batch_id, created_at DESC);

CREATE OR REPLACE FUNCTION prevent_finished_good_movement_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'FinishedGoodMovement is append-only; write a correcting movement instead';
END;
$$;
DROP TRIGGER IF EXISTS finished_good_movement_append_only ON "FinishedGoodMovement";
CREATE TRIGGER finished_good_movement_append_only
  BEFORE UPDATE OR DELETE ON "FinishedGoodMovement"
  FOR EACH ROW EXECUTE FUNCTION prevent_finished_good_movement_mutation();

DROP POLICY IF EXISTS finished_good_movement_tenant_isolation ON "FinishedGoodMovement";
CREATE POLICY finished_good_movement_tenant_isolation ON "FinishedGoodMovement"
  FOR ALL USING (shop_id = NULLIF(current_setting('app.shop_id', true), ''))
  WITH CHECK (shop_id = NULLIF(current_setting('app.shop_id', true), ''));

COMMIT;
