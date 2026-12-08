-- Reorder and minimum-stock thresholds are operational settings, not global
-- Item catalogue attributes. Store them on the shop-specific projection.
ALTER TABLE "InventoryProjection"
  ADD COLUMN IF NOT EXISTS "reorder_point" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "min_stock" DOUBLE PRECISION NOT NULL DEFAULT 0;

-- Preserve the legacy value only where a SKU is used by exactly one shop.
-- Ambiguous shared SKUs are intentionally reset to 0 and must be configured
-- per shop; never copy one tenant's threshold into another tenant.
UPDATE "InventoryProjection" p
SET "reorder_point" = COALESCE(i."reorder_point", 0),
    "min_stock" = COALESCE(i."min_stock", 0)
FROM "Item" i
WHERE i."item_id" = p."item_id"
  AND (
    SELECT COUNT(DISTINCT p2."shop_id")
    FROM "InventoryProjection" p2
    WHERE p2."item_id" = p."item_id"
  ) = 1;
