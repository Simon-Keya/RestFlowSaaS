-- Tenant hierarchy write integrity. The app still uses the tenant-scoped
-- Prisma connection for these endpoints; this migration hardens the write
-- invariants until the narrow control-plane RPC cutover is completed.

CREATE OR REPLACE FUNCTION public.enforce_active_tenant_owner()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  remaining_owners bigint;
BEGIN
  IF OLD.role::text = 'OWNER' AND OLD.is_active = TRUE
     AND (NEW.role::text <> 'OWNER' OR NEW.is_active = FALSE) THEN
    -- Serialize all owner-removal attempts for this tenant.
    PERFORM 1 FROM public.tenants WHERE id = OLD.tenant_id FOR UPDATE;
    SELECT COUNT(*) INTO remaining_owners
    FROM public.memberships
    WHERE tenant_id = OLD.tenant_id
      AND role::text = 'OWNER'
      AND is_active = TRUE
      AND id <> OLD.id;
    IF remaining_owners = 0 THEN
      RAISE EXCEPTION 'a tenant must retain at least one active OWNER'
        USING ERRCODE = '23514', CONSTRAINT = 'tenant_requires_active_owner';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.enforce_active_tenant_owner() FROM PUBLIC;
DROP TRIGGER IF EXISTS memberships_require_active_owner ON public.memberships;
CREATE TRIGGER memberships_require_active_owner
BEFORE UPDATE OF role, is_active ON public.memberships
FOR EACH ROW EXECUTE FUNCTION public.enforce_active_tenant_owner();
