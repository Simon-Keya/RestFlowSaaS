-- Run after 20261208160000_tenant_rls_policy_coverage.sql.
-- This verifies policy definitions exist; it does not assert RLS is enabled.
DO $$
DECLARE
  missing_count integer;
BEGIN
  SELECT COUNT(*) INTO missing_count
  FROM information_schema.tables t
  WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE'
    AND (
      (EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema=t.table_schema AND c.table_name=t.table_name AND c.column_name='shop_id')
       AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname=t.table_schema AND p.tablename=t.table_name AND p.policyname LIKE '%_shop_scope'))
      OR
      (NOT EXISTS (SELECT 1 FROM information_schema.columns sc WHERE sc.table_schema=t.table_schema AND sc.table_name=t.table_name AND sc.column_name='shop_id')
       AND EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema=t.table_schema AND c.table_name=t.table_name AND c.column_name='tenant_id')
       AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname=t.table_schema AND p.tablename=t.table_name AND p.policyname LIKE '%_tenant_scope'))
    );
  IF missing_count > 0 THEN
    RAISE EXCEPTION '% tenant-owned tables have no policy definition', missing_count;
  END IF;
END $$;
