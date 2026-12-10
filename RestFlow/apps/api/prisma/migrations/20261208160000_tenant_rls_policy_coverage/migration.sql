-- Complete policy definitions for tenant-owned tables discovered by schema.
-- This migration intentionally does NOT ENABLE or FORCE RLS. Activation is a
-- separate controlled release gate after all application/worker callsites
-- and least-privilege runtime roles have been verified.
BEGIN;

DO $$
DECLARE
  rec record;
  policy_name text;
  predicate text;
BEGIN
  FOR rec IN
    SELECT c.table_name, c.data_type
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = 'public'
      AND c.column_name = 'shop_id'
      AND t.table_type = 'BASE TABLE'
  LOOP
    policy_name := left(rec.table_name, 40) || '_' || substr(md5(rec.table_name), 1, 8) || '_shop_scope';
    IF rec.data_type = 'uuid' THEN
      predicate := format('%I::text = NULLIF(current_setting(''app.internal_shop_id'', true), '''')', 'shop_id');
    ELSE
      predicate := format('%I::text = NULLIF(current_setting(''app.shop_id'', true), '''')', 'shop_id');
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', policy_name, rec.table_name);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL USING (%s) WITH CHECK (%s)', policy_name, rec.table_name, predicate, predicate);
  END LOOP;

  -- Tenant-owned control-plane tables without a shop_id column.
  FOR rec IN
    SELECT c.table_name, c.data_type
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = 'public'
      AND c.column_name = 'tenant_id'
      AND t.table_type = 'BASE TABLE'
      AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns sc
        WHERE sc.table_schema = c.table_schema
          AND sc.table_name = c.table_name
          AND sc.column_name = 'shop_id'
      )
  LOOP
    policy_name := left(rec.table_name, 40) || '_' || substr(md5(rec.table_name), 1, 8) || '_tenant_scope';
    predicate := format('%I::text = NULLIF(current_setting(''app.tenant_id'', true), '''')', 'tenant_id');
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', policy_name, rec.table_name);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL USING (%s) WITH CHECK (%s)', policy_name, rec.table_name, predicate, predicate);
  END LOOP;
END $$;

COMMIT;
