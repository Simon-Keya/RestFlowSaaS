-- Run after migrations with a database owner/admin connection.
DO $verify$
DECLARE
  fn text;
  expected text[] := ARRAY[
    'resolve_org_membership(text,text)',
    'update_org_tenant_name(text,text,text)',
    'list_org_shops(text,text)',
    'list_org_team_members(text,text)',
    'create_org_shop(text,text,text,text,text,text)',
    'update_org_shop(text,text,text,text,boolean)',
    'invite_org_member(text,text,text,text,text[],text[])',
    'patch_org_membership(text,text,text,text,boolean)',
    'replace_org_membership_shops(text,text,text,text[])'
  ];
BEGIN
  FOREACH fn IN ARRAY expected LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND (p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')') = fn
        AND p.prosecdef = TRUE
        AND p.proconfig @> ARRAY['search_path=pg_catalog, public']
    ) THEN
      RAISE EXCEPTION 'missing or unsafe SECURITY DEFINER RPC: %', fn;
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'list_org_shops'
      AND pg_catalog.pg_get_functiondef(p.oid) ILIKE '%membership_shops%'
      AND pg_catalog.pg_get_functiondef(p.oid) ILIKE '%actor.role%'
  ) THEN
    RAISE EXCEPTION 'list_org_shops does not enforce branch grants for non-admin members';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger tr
    JOIN pg_catalog.pg_class c ON c.oid = tr.tgrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname='public' AND c.relname='memberships'
      AND tr.tgname='memberships_prevent_last_owner_delete' AND NOT tr.tgisinternal
  ) THEN
    RAISE EXCEPTION 'last-active-owner DELETE protection trigger is missing';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'restflow_control_plane') THEN
    RAISE EXCEPTION 'restflow_control_plane role is missing';
  END IF;

  IF has_table_privilege('restflow_control_plane', 'public.memberships', 'SELECT')
     OR has_table_privilege('restflow_control_plane', 'public.tenants', 'SELECT')
     OR has_table_privilege('restflow_control_plane', 'public.shops', 'SELECT')
     OR has_table_privilege('restflow_control_plane', 'public.users', 'SELECT')
     OR has_table_privilege('restflow_control_plane', 'public.membership_shops', 'SELECT') THEN
    RAISE EXCEPTION 'control-plane role has broad direct SELECT access to org/team tables';
  END IF;

  IF NOT has_function_privilege('restflow_control_plane', 'public.resolve_org_membership(text,text)', 'EXECUTE')
     OR NOT has_function_privilege('restflow_control_plane', 'public.list_org_shops(text,text)', 'EXECUTE')
     OR NOT has_function_privilege('restflow_control_plane', 'public.update_org_tenant_name(text,text,text)', 'EXECUTE')
     OR NOT has_function_privilege('restflow_control_plane', 'public.list_org_team_members(text,text)', 'EXECUTE')
     OR NOT has_function_privilege('restflow_control_plane', 'public.create_org_shop(text,text,text,text,text,text)', 'EXECUTE')
     OR NOT has_function_privilege('restflow_control_plane', 'public.update_org_shop(text,text,text,text,boolean)', 'EXECUTE')
     OR NOT has_function_privilege('restflow_control_plane', 'public.invite_org_member(text,text,text,text,text[],text[])', 'EXECUTE')
     OR NOT has_function_privilege('restflow_control_plane', 'public.patch_org_membership(text,text,text,text,boolean)', 'EXECUTE')
     OR NOT has_function_privilege('restflow_control_plane', 'public.replace_org_membership_shops(text,text,text,text[])', 'EXECUTE') THEN
    RAISE EXCEPTION 'control-plane role is missing required org/team RPC EXECUTE grants';
  END IF;
END
$verify$;
