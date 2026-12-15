-- Narrow control-plane read RPCs for organization and team administration.
-- The control-plane login receives EXECUTE only, not direct table SELECT.
-- Mutating org/team operations intentionally remain on the tenant application
-- connection until their write RPCs and tenant-scoped transaction contract land.

CREATE OR REPLACE FUNCTION public.resolve_org_membership(p_user_id text, p_tenant_id text)
RETURNS TABLE (
  membership_id text,
  tenant_id text,
  membership_role text,
  tenant_name text,
  tenant_status text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT m.id::text, m.tenant_id::text, m.role::text,
         t.name::text, t.status::text
  FROM public.memberships m
  JOIN public.tenants t ON t.id = m.tenant_id
  WHERE m.user_id = p_user_id
    AND m.tenant_id = p_tenant_id
    AND m.is_active = TRUE
    AND t.status::text = 'ACTIVE'
  LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.update_org_tenant_name(
  p_user_id text,
  p_tenant_id text,
  p_name text
)
RETURNS TABLE (
  tenant_id text,
  tenant_name text,
  tenant_status text,
  membership_role text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_role text;
BEGIN
  IF p_name IS NULL OR length(btrim(p_name)) = 0 THEN
    RAISE EXCEPTION 'name required' USING ERRCODE = '22023';
  END IF;

  -- Serialize tenant administration and revalidate the actor after locking.
  PERFORM 1 FROM public.tenants t WHERE t.id = p_tenant_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'tenant not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT m.role::text INTO v_role
  FROM public.memberships m
  JOIN public.tenants t ON t.id = m.tenant_id
  WHERE m.tenant_id = p_tenant_id
    AND m.user_id = p_user_id
    AND m.is_active = TRUE
    AND t.status::text = 'ACTIVE'
  FOR UPDATE OF m;

  IF v_role IS NULL THEN
    RAISE EXCEPTION 'active tenant membership required' USING ERRCODE = '42501';
  END IF;
  IF v_role NOT IN ('OWNER', 'ADMIN') THEN
    RAISE EXCEPTION 'OWNER or ADMIN required' USING ERRCODE = '42501';
  END IF;

  UPDATE public.tenants
  SET name = btrim(p_name), updated_at = CURRENT_TIMESTAMP
  WHERE id = p_tenant_id;

  RETURN QUERY
  SELECT t.id::text, t.name::text, t.status::text, v_role
  FROM public.tenants t WHERE t.id = p_tenant_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.list_org_shops(p_user_id text, p_tenant_id text)
RETURNS TABLE (
  id text,
  legacy_shop_id text,
  name text,
  is_active boolean,
  code text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT s.id::text, s.legacy_shop_id::text, s.name::text,
         s.is_active, s.code::text
  FROM public.shops s
  JOIN public.tenants t ON t.id = s.tenant_id
  WHERE s.tenant_id = p_tenant_id
    AND t.status::text = 'ACTIVE'
    AND EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.tenant_id = s.tenant_id
        AND m.user_id = p_user_id
        AND m.is_active = TRUE
    )
  ORDER BY s.legacy_shop_id;
$function$;

CREATE OR REPLACE FUNCTION public.list_org_team_members(p_user_id text, p_tenant_id text)
RETURNS TABLE (
  membership_id text,
  user_id text,
  email text,
  name text,
  role text,
  is_active boolean,
  shop_ids text,
  legacy_shop_ids text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT m.id::text, m.user_id::text, u.email::text, u.name::text,
         m.role::text, m.is_active,
         string_agg(DISTINCT s.id::text, ',' ORDER BY s.id::text),
         string_agg(DISTINCT s.legacy_shop_id::text, ',' ORDER BY s.legacy_shop_id::text)
  FROM public.memberships m
  JOIN public.users u ON u.id = m.user_id
  JOIN public.tenants t ON t.id = m.tenant_id
  LEFT JOIN public.membership_shops ms ON ms.membership_id = m.id
  LEFT JOIN public.shops s ON s.id = ms.shop_id AND s.tenant_id = m.tenant_id
  WHERE m.tenant_id = p_tenant_id
    AND t.status::text = 'ACTIVE'
    AND EXISTS (
      SELECT 1 FROM public.memberships actor
      WHERE actor.tenant_id = p_tenant_id
        AND actor.user_id = p_user_id
        AND actor.is_active = TRUE
        AND actor.role::text IN ('OWNER', 'ADMIN')
    )
  GROUP BY m.id, m.user_id, u.email, u.name, m.role, m.is_active, m.created_at
  ORDER BY m.created_at;
$function$;

REVOKE ALL ON FUNCTION public.resolve_org_membership(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.list_org_shops(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.update_org_tenant_name(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.list_org_team_members(text, text) FROM PUBLIC;

DO $grant$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'restflow_control_plane'
  ) THEN
    RAISE EXCEPTION 'required role restflow_control_plane is missing; provision the least-privilege role before applying this migration';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname = 'restflow_control_plane'
      AND (NOT rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolbypassrls)
  ) THEN
    RAISE EXCEPTION 'restflow_control_plane must be LOGIN, NOINHERIT, NOSUPERUSER, NOCREATEDB, NOCREATEROLE and NOBYPASSRLS';
  END IF;

  GRANT EXECUTE ON FUNCTION public.resolve_org_membership(text, text) TO restflow_control_plane;
  GRANT EXECUTE ON FUNCTION public.list_org_shops(text, text) TO restflow_control_plane;
  GRANT EXECUTE ON FUNCTION public.update_org_tenant_name(text, text, text) TO restflow_control_plane;
  GRANT EXECUTE ON FUNCTION public.list_org_team_members(text, text) TO restflow_control_plane;
END
$grant$;
