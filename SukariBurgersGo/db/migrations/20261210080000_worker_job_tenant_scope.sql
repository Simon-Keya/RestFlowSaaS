-- Tenant-scoped jobs must have an authoritative durable shop identifier.
-- Resolve/repair legacy rows before applying this migration; fail closed rather
-- than deriving authority from an untrusted JSON payload at execution time.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "BackgroundJob"
    WHERE shop_id IS NULL OR btrim(shop_id) = '' OR shop_id = '*'
  ) THEN
    RAISE EXCEPTION 'BackgroundJob contains rows without a valid durable shop_id; repair or cancel them before applying worker tenant scope migration';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "BackgroundJob"
    WHERE payload ? 'shop_id' AND payload->>'shop_id' <> shop_id
  ) THEN
    RAISE EXCEPTION 'BackgroundJob contains payload/shop_id scope mismatches; repair or cancel them before applying worker tenant scope migration';
  END IF;
END $$;

ALTER TABLE "BackgroundJob"
  ALTER COLUMN shop_id SET NOT NULL;

ALTER TABLE "BackgroundJob"
  ADD CONSTRAINT background_job_shop_id_nonempty
  CHECK (btrim(shop_id) <> '' AND shop_id <> '*');

ALTER TABLE "BackgroundJob"
  ADD CONSTRAINT background_job_payload_shop_matches
  CHECK (NOT (payload ? 'shop_id') OR payload->>'shop_id' = shop_id);
