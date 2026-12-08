-- Shop scope must always be explicit for tenant-owned rows.
-- This removes legacy defaults across all shop_id columns without rewriting
-- existing values. RestFlow has not been deployed, so historical migration
-- definitions are also corrected to avoid creating these defaults at all.
DO $$
DECLARE
  scoped_column RECORD;
BEGIN
  FOR scoped_column IN
    SELECT table_schema, table_name, column_name
    FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND column_name = 'shop_id'
      AND column_default IS NOT NULL
  LOOP
    EXECUTE format(
      'ALTER TABLE %I.%I ALTER COLUMN %I DROP DEFAULT',
      scoped_column.table_schema, scoped_column.table_name, scoped_column.column_name
    );
  END LOOP;
END $$;
