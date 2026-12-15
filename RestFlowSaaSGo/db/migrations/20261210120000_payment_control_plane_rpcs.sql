-- Narrow, read-only SECURITY DEFINER entry points for provider callbacks.
-- The callback role receives EXECUTE only; it does not receive broad SELECT
-- access to tenant tables or the global Event table.
CREATE OR REPLACE FUNCTION public.resolve_payment_callback_tenant(p_legacy_shop_id text)
RETURNS TABLE (
  internal_shop_id text,
  legacy_shop_id text,
  tenant_id text,
  tenant_status text,
  membership_id text,
  user_id text,
  membership_role text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT s.id::text, s.legacy_shop_id::text, t.id::text, t.status::text,
         m.id::text, m.user_id::text, m.role::text
  FROM public.shops s
  JOIN public.tenants t ON t.id = s.tenant_id
  JOIN public.membership_shops ms ON ms.shop_id = s.id
  JOIN public.memberships m ON m.id = ms.membership_id
  WHERE s.legacy_shop_id = p_legacy_shop_id
    AND s.is_active = TRUE
    AND t.status::text = 'ACTIVE'
    AND m.is_active = TRUE
  ORDER BY m.created_at ASC
  LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.find_mpesa_stk_initiation(p_checkout_request_id text)
RETURNS TABLE (
  event_id text,
  shop_id text,
  event_payload jsonb,
  created_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT e.id::text, e.shop_id::text, e.payload, e.created_at
  FROM public."Event" e
  WHERE e.event_type = 'mpesa_stk_initiated'
    AND e.payload->>'checkout_request_id' = p_checkout_request_id
  ORDER BY e.created_at DESC
  LIMIT 1;
$function$;


CREATE OR REPLACE FUNCTION public.resolve_tenant_billing_admin(p_user_id text, p_tenant_id text)
RETURNS TABLE (
  tenant_id text,
  membership_role text,
  tenant_status text,
  tenant_name text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT m.tenant_id::text, m.role::text, t.status::text, t.name::text
  FROM public.memberships m
  JOIN public.tenants t ON t.id = m.tenant_id
  WHERE m.user_id = p_user_id
    AND m.tenant_id = p_tenant_id
    AND m.is_active = TRUE
  LIMIT 1;
$function$;

REVOKE ALL ON FUNCTION public.resolve_payment_callback_tenant(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.resolve_tenant_billing_admin(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.find_mpesa_stk_initiation(text) FROM PUBLIC;
DO $grant$
BEGIN
  -- Fail the migration rather than silently installing unusable RPCs. The
  -- dedicated login role must be provisioned before this migration runs.
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'restflow_control_plane') THEN
    RAISE EXCEPTION 'required role restflow_control_plane is missing; provision the least-privilege role before applying this migration';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname = 'restflow_control_plane'
      AND (NOT rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolbypassrls)
  ) THEN
    RAISE EXCEPTION 'restflow_control_plane must be LOGIN, NOINHERIT, NOSUPERUSER, NOCREATEDB, NOCREATEROLE and NOBYPASSRLS';
  END IF;

  GRANT EXECUTE ON FUNCTION public.resolve_payment_callback_tenant(text) TO restflow_control_plane;
  GRANT EXECUTE ON FUNCTION public.resolve_tenant_billing_admin(text, text) TO restflow_control_plane;
  GRANT EXECUTE ON FUNCTION public.find_mpesa_stk_initiation(text) TO restflow_control_plane;
  GRANT SELECT ON TABLE public.billing_plans TO restflow_control_plane;
END
$grant$;
