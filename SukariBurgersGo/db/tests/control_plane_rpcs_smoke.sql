-- Run as a migration/test operator after applying 20261210120000_payment_control_plane_rpcs
-- and provisioning restflow_control_plane. This verifies that the limited role
-- can execute the RPCs without receiving direct tenant-table SELECT privileges.
BEGIN;
SET LOCAL ROLE restflow_control_plane;
DO $$
DECLARE
  callback_rows integer;
  stk_rows integer;
  billing_rows integer;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'control-plane role must not be superuser or BYPASSRLS';
  END IF;
  IF has_table_privilege(current_user, 'public.shops', 'SELECT')
     OR has_table_privilege(current_user, 'public.tenants', 'SELECT')
     OR has_table_privilege(current_user, 'public.memberships', 'SELECT')
     OR has_table_privilege(current_user, 'public.membership_shops', 'SELECT')
     OR has_table_privilege(current_user, 'public.\"Event\"', 'SELECT') THEN
    RAISE EXCEPTION 'control-plane role has unexpected direct tenant-table SELECT privilege';
  END IF;
  IF NOT has_table_privilege(current_user, 'public.billing_plans', 'SELECT') THEN
    RAISE EXCEPTION 'control-plane role is missing billing_plans SELECT';
  END IF;
  IF NOT has_function_privilege(current_user, 'public.resolve_payment_callback_tenant(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'missing EXECUTE on resolve_payment_callback_tenant';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger tr
    JOIN pg_catalog.pg_class c ON c.oid = tr.tgrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'memberships'
      AND tr.tgname = 'memberships_require_active_owner' AND NOT tr.tgisinternal
  ) THEN
    RAISE EXCEPTION 'missing active tenant owner integrity trigger';
  END IF;
  IF NOT has_function_privilege(current_user, 'public.find_mpesa_stk_initiation(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'missing EXECUTE on find_mpesa_stk_initiation';
  END IF;
  IF NOT has_function_privilege(current_user, 'public.resolve_tenant_billing_admin(text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'missing EXECUTE on resolve_tenant_billing_admin';
  END IF;
  SELECT count(*) INTO callback_rows FROM public.resolve_payment_callback_tenant('__restflow_nonexistent_shop__');
  SELECT count(*) INTO stk_rows FROM public.find_mpesa_stk_initiation('__restflow_nonexistent_checkout__');
  SELECT count(*) INTO billing_rows FROM public.resolve_tenant_billing_admin('__restflow_nonexistent_user__', '__restflow_nonexistent_tenant__');
  IF callback_rows <> 0 OR stk_rows <> 0 OR billing_rows <> 0 THEN
    RAISE EXCEPTION 'RPC smoke test returned unexpected fixture rows';
  END IF;
END
$$;
ROLLBACK;
