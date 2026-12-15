-- Projection replay must not mint duplicate physical lots for the same source
-- event/output item/batch. Repair duplicate historical lots before migration.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "InventoryBatch"
    WHERE event_id IS NOT NULL
    GROUP BY event_id, item_id, batch_number
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'InventoryBatch contains duplicate event/item/batch lots; reconcile duplicates before applying idempotency index';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS inventory_batch_event_item_batch_uq
  ON "InventoryBatch" (event_id, item_id, batch_number)
  WHERE event_id IS NOT NULL;
