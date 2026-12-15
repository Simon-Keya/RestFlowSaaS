-- RestFlow RLS policies for tenant-owned tables.
-- Prerequisites: transaction-local settings app.tenant_id, app.shop_id (legacy),
-- app.internal_shop_id, app.user_id, app.membership_id, app.role via tenantdb / withTenantDatabaseScope.
-- Application role must NOT be table owner (or FORCE RLS is applied).

BEGIN;

-- ---------------------------------------------------------------------------
-- Helpers: current settings (empty string if unset)
-- ---------------------------------------------------------------------------
-- current_setting('app.tenant_id', true) returns NULL when missing with missing_ok

-- ---------------------------------------------------------------------------
-- Tenant hierarchy tables
-- ---------------------------------------------------------------------------
ALTER TABLE IF EXISTS tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS tenants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenants_select_member ON tenants;
CREATE POLICY tenants_select_member ON tenants
  FOR SELECT USING (
    id::text = NULLIF(current_setting('app.tenant_id', true), '')
  );
DROP POLICY IF EXISTS tenants_update_admin ON tenants;
CREATE POLICY tenants_update_admin ON tenants
  FOR UPDATE USING (
    id::text = NULLIF(current_setting('app.tenant_id', true), '')
    AND upper(COALESCE(NULLIF(current_setting('app.role', true), ''), '')) IN ('OWNER', 'ADMIN')
  );

ALTER TABLE IF EXISTS shops ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS shops FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS shops_tenant_isolation ON shops;
CREATE POLICY shops_tenant_isolation ON shops
  FOR ALL USING (
    tenant_id::text = NULLIF(current_setting('app.tenant_id', true), '')
  )
  WITH CHECK (
    tenant_id::text = NULLIF(current_setting('app.tenant_id', true), '')
  );

ALTER TABLE IF EXISTS memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS memberships FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS memberships_tenant_isolation ON memberships;
CREATE POLICY memberships_tenant_isolation ON memberships
  FOR ALL USING (
    tenant_id::text = NULLIF(current_setting('app.tenant_id', true), '')
  )
  WITH CHECK (
    tenant_id::text = NULLIF(current_setting('app.tenant_id', true), '')
  );

ALTER TABLE IF EXISTS membership_shops ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS membership_shops FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS membership_shops_via_membership ON membership_shops;
CREATE POLICY membership_shops_via_membership ON membership_shops
  FOR ALL USING (
    membership_id::text = NULLIF(current_setting('app.membership_id', true), '')
    OR EXISTS (
      SELECT 1 FROM memberships m
      WHERE m.id = membership_shops.membership_id
        AND m.tenant_id::text = NULLIF(current_setting('app.tenant_id', true), '')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM memberships m
      WHERE m.id = membership_shops.membership_id
        AND m.tenant_id::text = NULLIF(current_setting('app.tenant_id', true), '')
    )
  );

-- ---------------------------------------------------------------------------
-- Operational tables keyed by legacy shop_id (text)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'InventoryProjection',
    'InventoryBatch',
    'InventoryMovement',
    'Event'
  ]
  LOOP
    IF to_regclass(format('public.%I', t)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
      EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_shop_isolation', t);
      EXECUTE format(
        'CREATE POLICY %I ON %I FOR ALL USING (
           shop_id = NULLIF(current_setting(''app.shop_id'', true), '''')
         ) WITH CHECK (
           shop_id = NULLIF(current_setting(''app.shop_id'', true), '''')
         )',
        t || '_shop_isolation', t
      );
    END IF;
  END LOOP;
END $$;

-- Recipe tables if shop-scoped column exists
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'Recipe' AND column_name = 'shop_id'
  ) THEN
    ALTER TABLE "Recipe" ENABLE ROW LEVEL SECURITY;
    ALTER TABLE "Recipe" FORCE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS recipe_shop_isolation ON "Recipe";
    CREATE POLICY recipe_shop_isolation ON "Recipe"
      FOR ALL USING (shop_id = NULLIF(current_setting('app.shop_id', true), ''))
      WITH CHECK (shop_id = NULLIF(current_setting('app.shop_id', true), ''));
  END IF;
END $$;

COMMIT;
