-- Diagnostic only. This script does not enable or change RLS.
-- Run with the same database role used by each application runtime.

SELECT
    current_user AS database_role,
    r.rolsuper AS is_superuser,
    r.rolbypassrls AS bypasses_rls
FROM pg_roles r
WHERE r.rolname = current_user;

-- List public tables that appear to have tenant/shop ownership columns and
-- report whether RLS is enabled/forced. Review every row before policy rollout.
SELECT
    n.nspname AS schema_name,
    c.relname AS table_name,
    c.relrowsecurity AS rls_enabled,
    c.relforcerowsecurity AS rls_forced,
    bool_or(a.attname = 'tenant_id') AS has_tenant_id,
    bool_or(a.attname = 'shop_id') AS has_shop_id
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p')
GROUP BY n.nspname, c.relname, c.relrowsecurity, c.relforcerowsecurity
HAVING bool_or(a.attname IN ('tenant_id', 'shop_id'))
ORDER BY c.relname;

-- Context values should be empty outside a transaction that explicitly sets
-- them. Do not set them at session scope on pooled connections.
SELECT
    current_setting('app.user_id', true) AS app_user_id,
    current_setting('app.tenant_id', true) AS app_tenant_id,
    current_setting('app.shop_id', true) AS app_shop_id,
    current_setting('app.internal_shop_id', true) AS app_internal_shop_id,
    current_setting('app.membership_id', true) AS app_membership_id,
    current_setting('app.role', true) AS app_role;
