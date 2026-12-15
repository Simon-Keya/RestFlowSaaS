-- Branch visibility must follow the caller's branch grants. OWNER/ADMIN may
-- enumerate every active tenant branch; other members see only granted shops.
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
  JOIN public.memberships actor
    ON actor.tenant_id = s.tenant_id
   AND actor.user_id = p_user_id
   AND actor.is_active = TRUE
  WHERE s.tenant_id = p_tenant_id
    AND t.status::text = 'ACTIVE'
    AND (
      actor.role::text IN ('OWNER', 'ADMIN')
      OR EXISTS (
        SELECT 1
        FROM public.membership_shops grant_row
        WHERE grant_row.membership_id = actor.id
          AND grant_row.shop_id = s.id
      )
    )
  ORDER BY s.legacy_shop_id;
$function$;

REVOKE ALL ON FUNCTION public.list_org_shops(text, text) FROM PUBLIC;
DO $grant$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'restflow_control_plane'
  ) THEN
    RAISE EXCEPTION 'required role restflow_control_plane is missing';
  END IF;
  GRANT EXECUTE ON FUNCTION public.list_org_shops(text, text) TO restflow_control_plane;
END
$grant$;
