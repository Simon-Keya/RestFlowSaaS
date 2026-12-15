-- Shop-scoped recipe ownership and inventory thresholds.
-- Safe to apply after the tenant hierarchy migration. This mirrors the NestJS
-- Prisma migrations so Go-only bootstrap environments have the same schema.

ALTER TABLE "Recipe" ADD COLUMN IF NOT EXISTS "shop_id" TEXT;

UPDATE "Recipe" r
SET "shop_id" = (
  SELECT e."shop_id"
  FROM "Event" e
  WHERE e."event_type" = 'recipe_created'
    AND e."shop_id" IS NOT NULL
    AND (
      e."payload"->>'recipe_id' = r."id"
      OR e."payload"->>'recipe_code' = r."recipe_code'
    )
  ORDER BY e."created_at" DESC
  LIMIT 1
)
WHERE r."shop_id" IS NULL;

DO $$
DECLARE active_shop_count INTEGER;
DECLARE only_shop_id TEXT;
BEGIN
  SELECT COUNT(*), MIN("legacy_shop_id")
    INTO active_shop_count, only_shop_id
  FROM "shops"
  WHERE "is_active" = true;

  IF active_shop_count = 1 THEN
    UPDATE "Recipe" SET "shop_id" = only_shop_id WHERE "shop_id" IS NULL;
  END IF;

  IF EXISTS (SELECT 1 FROM "Recipe" WHERE "shop_id" IS NULL OR btrim("shop_id") = '') THEN
    RAISE EXCEPTION 'Recipe tenant backfill incomplete: map every remaining Recipe row to an active shop before continuing';
  END IF;
END $$;

ALTER TABLE "Recipe" ALTER COLUMN "shop_id" SET NOT NULL;
DROP INDEX IF EXISTS "Recipe_recipe_code_key";
CREATE UNIQUE INDEX IF NOT EXISTS "Recipe_shop_id_recipe_code_key"
  ON "Recipe" ("shop_id", "recipe_code");
CREATE INDEX IF NOT EXISTS "Recipe_shop_id_item_id_idx"
  ON "Recipe" ("shop_id", "item_id");
CREATE INDEX IF NOT EXISTS "Recipe_shop_id_is_active_idx"
  ON "Recipe" ("shop_id", "is_active");
CREATE INDEX IF NOT EXISTS "Recipe_shop_id_category_idx"
  ON "Recipe" ("shop_id", "category");

ALTER TABLE "InventoryProjection"
  ADD COLUMN IF NOT EXISTS "reorder_point" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "min_stock" DOUBLE PRECISION NOT NULL DEFAULT 0;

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
