-- Atomic org/team write RPCs. The control-plane role receives EXECUTE only.
-- Every operation locks the tenant first, then revalidates the actor and target.

CREATE OR REPLACE FUNCTION public.create_org_shop(
  p_user_id text, p_tenant_id text, p_shop_id text, p_legacy_shop_id text,
  p_name text, p_code text
) RETURNS TABLE(id text, tenant_id text, legacy_shop_id text, name text, is_active boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $fn$
DECLARE v_role text;
BEGIN
  IF p_name IS NULL OR length(btrim(p_name)) = 0 THEN RAISE EXCEPTION 'name required' USING ERRCODE='22023'; END IF;
  PERFORM 1 FROM public.tenants t WHERE t.id=p_tenant_id AND t.status::text='ACTIVE' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'active tenant required' USING ERRCODE='42501'; END IF;
  SELECT m.role::text INTO v_role FROM public.memberships m
   WHERE m.tenant_id=p_tenant_id AND m.user_id=p_user_id AND m.is_active FOR UPDATE;
  IF v_role NOT IN ('OWNER','ADMIN') OR v_role IS NULL THEN RAISE EXCEPTION 'OWNER or ADMIN required' USING ERRCODE='42501'; END IF;
  INSERT INTO public.shops(id,tenant_id,legacy_shop_id,name,code,is_active,created_at,updated_at)
   VALUES(p_shop_id,p_tenant_id,p_legacy_shop_id,btrim(p_name),NULLIF(btrim(p_code),''),TRUE,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP);
  INSERT INTO public.membership_shops(id,membership_id,shop_id,created_at)
   SELECT gen_random_uuid()::text,m.id,p_shop_id,CURRENT_TIMESTAMP FROM public.memberships m
   WHERE m.tenant_id=p_tenant_id AND m.is_active AND m.role::text IN ('OWNER','ADMIN')
   ON CONFLICT(membership_id,shop_id) DO NOTHING;
  RETURN QUERY SELECT s.id,s.tenant_id,s.legacy_shop_id,s.name,s.is_active FROM public.shops s WHERE s.id=p_shop_id AND s.tenant_id=p_tenant_id;
END $fn$;

CREATE OR REPLACE FUNCTION public.update_org_shop(
 p_user_id text,p_tenant_id text,p_shop_id text,p_name text,p_is_active boolean
) RETURNS TABLE(id text,legacy_shop_id text,name text,is_active boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE v_role text;
BEGIN
 PERFORM 1 FROM public.tenants t WHERE t.id=p_tenant_id AND t.status::text='ACTIVE' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'active tenant required' USING ERRCODE='42501'; END IF;
 SELECT m.role::text INTO v_role FROM public.memberships m WHERE m.tenant_id=p_tenant_id AND m.user_id=p_user_id AND m.is_active FOR UPDATE;
 IF v_role NOT IN ('OWNER','ADMIN') OR v_role IS NULL THEN RAISE EXCEPTION 'OWNER or ADMIN required' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.shops s WHERE s.id=p_shop_id AND s.tenant_id=p_tenant_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'shop not found' USING ERRCODE='P0002'; END IF;
 UPDATE public.shops s SET name=COALESCE(NULLIF(btrim(p_name),''),s.name),is_active=COALESCE(p_is_active,s.is_active),updated_at=CURRENT_TIMESTAMP
  WHERE s.id=p_shop_id AND s.tenant_id=p_tenant_id;
 RETURN QUERY SELECT s.id,s.legacy_shop_id,s.name,s.is_active FROM public.shops s WHERE s.id=p_shop_id AND s.tenant_id=p_tenant_id;
END $fn$;

CREATE OR REPLACE FUNCTION public.invite_org_member(
 p_user_id text,p_tenant_id text,p_email text,p_role text,p_shop_ids text[],p_legacy_shop_ids text[]
) RETURNS TABLE(membership_id text,user_id text,role text,shop_ids text[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE v_actor_role text; v_target_id text; v_existing_role text; v_membership_id text; v_shop_ids text[];
BEGIN
 PERFORM 1 FROM public.tenants t WHERE t.id=p_tenant_id AND t.status::text='ACTIVE' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'active tenant required' USING ERRCODE='42501'; END IF;
 SELECT m.role::text INTO v_actor_role FROM public.memberships m WHERE m.tenant_id=p_tenant_id AND m.user_id=p_user_id AND m.is_active FOR UPDATE;
 IF v_actor_role NOT IN ('OWNER','ADMIN') OR v_actor_role IS NULL THEN RAISE EXCEPTION 'OWNER or ADMIN required' USING ERRCODE='42501'; END IF;
 IF p_role NOT IN ('OWNER','ADMIN','MANAGER','KITCHEN','POS','VIEWER') THEN RAISE EXCEPTION 'invalid role' USING ERRCODE='22023'; END IF;
 IF p_role='OWNER' AND v_actor_role<>'OWNER' THEN RAISE EXCEPTION 'only OWNER may grant OWNER' USING ERRCODE='42501'; END IF;
 SELECT u.id INTO v_target_id FROM public.users u WHERE lower(u.email)=lower(btrim(p_email)) LIMIT 1;
 IF v_target_id IS NULL THEN RAISE EXCEPTION 'user must register before invitation' USING ERRCODE='P0002'; END IF;
 SELECT m.id,m.role::text INTO v_membership_id,v_existing_role FROM public.memberships m WHERE m.tenant_id=p_tenant_id AND m.user_id=v_target_id FOR UPDATE;
 IF v_existing_role='OWNER' AND v_actor_role<>'OWNER' THEN RAISE EXCEPTION 'only OWNER may change another OWNER' USING ERRCODE='42501'; END IF;
 IF COALESCE(cardinality(p_shop_ids),0)>0 THEN
   SELECT array_agg(DISTINCT s.id ORDER BY s.id) INTO v_shop_ids FROM public.shops s WHERE s.tenant_id=p_tenant_id AND s.is_active AND s.id=ANY(p_shop_ids);
 ELSIF COALESCE(cardinality(p_legacy_shop_ids),0)>0 THEN
   SELECT array_agg(DISTINCT s.id ORDER BY s.id) INTO v_shop_ids FROM public.shops s WHERE s.tenant_id=p_tenant_id AND s.is_active AND s.legacy_shop_id=ANY(p_legacy_shop_ids);
 ELSE
   SELECT array_agg(s.id ORDER BY s.id) INTO v_shop_ids FROM public.shops s WHERE s.tenant_id=p_tenant_id AND s.is_active;
 END IF;
 IF COALESCE(cardinality(v_shop_ids),0)=0 THEN RAISE EXCEPTION 'at least one active branch is required' USING ERRCODE='22023'; END IF;
 IF COALESCE(cardinality(p_shop_ids),0)>0 AND cardinality(v_shop_ids)<>(SELECT count(DISTINCT x) FROM unnest(p_shop_ids) x) THEN RAISE EXCEPTION 'invalid or inactive shop selection' USING ERRCODE='22023'; END IF;
 IF COALESCE(cardinality(p_legacy_shop_ids),0)>0 AND cardinality(v_shop_ids)<>(SELECT count(DISTINCT x) FROM unnest(p_legacy_shop_ids) x) THEN RAISE EXCEPTION 'invalid or inactive branch selection' USING ERRCODE='22023'; END IF;
 INSERT INTO public.memberships(id,tenant_id,user_id,role,is_active,created_at,updated_at)
 VALUES(COALESCE(v_membership_id,gen_random_uuid()::text),p_tenant_id,v_target_id,p_role::public."MembershipRole",TRUE,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
 ON CONFLICT(tenant_id,user_id) DO UPDATE SET role=EXCLUDED.role,is_active=TRUE,updated_at=CURRENT_TIMESTAMP RETURNING id INTO v_membership_id;
 DELETE FROM public.membership_shops ms WHERE ms.membership_id=v_membership_id;
 INSERT INTO public.membership_shops(id,membership_id,shop_id,created_at) SELECT gen_random_uuid()::text,v_membership_id,x,CURRENT_TIMESTAMP FROM unnest(v_shop_ids) x ON CONFLICT(membership_id,shop_id) DO NOTHING;
 RETURN QUERY SELECT v_membership_id,v_target_id,p_role,v_shop_ids;
END $fn$;

CREATE OR REPLACE FUNCTION public.patch_org_membership(
 p_user_id text,p_tenant_id text,p_membership_id text,p_role text,p_is_active boolean
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE v_actor_role text; v_target_role text; v_target_active boolean; v_next_role text; v_next_active boolean; v_owners bigint;
BEGIN
 PERFORM 1 FROM public.tenants t WHERE t.id=p_tenant_id AND t.status::text='ACTIVE' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'active tenant required' USING ERRCODE='42501'; END IF;
 SELECT m.role::text INTO v_actor_role FROM public.memberships m WHERE m.tenant_id=p_tenant_id AND m.user_id=p_user_id AND m.is_active FOR UPDATE;
 IF v_actor_role NOT IN ('OWNER','ADMIN') OR v_actor_role IS NULL THEN RAISE EXCEPTION 'OWNER or ADMIN required' USING ERRCODE='42501'; END IF;
 IF p_role IS NOT NULL AND p_role NOT IN ('OWNER','ADMIN','MANAGER','KITCHEN','POS','VIEWER') THEN RAISE EXCEPTION 'invalid role' USING ERRCODE='22023'; END IF;
 SELECT m.role::text,m.is_active INTO v_target_role,v_target_active FROM public.memberships m WHERE m.id=p_membership_id AND m.tenant_id=p_tenant_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'membership not found' USING ERRCODE='P0002'; END IF;
 IF v_target_role='OWNER' AND v_actor_role<>'OWNER' THEN RAISE EXCEPTION 'only OWNER may change another OWNER' USING ERRCODE='42501'; END IF;
 IF p_role='OWNER' AND v_actor_role<>'OWNER' THEN RAISE EXCEPTION 'only OWNER may grant OWNER' USING ERRCODE='42501'; END IF;
 v_next_role:=COALESCE(p_role,v_target_role); v_next_active:=COALESCE(p_is_active,v_target_active);
 IF v_target_role='OWNER' AND v_target_active AND (v_next_role<>'OWNER' OR NOT v_next_active) THEN
  SELECT count(*) INTO v_owners FROM public.memberships m WHERE m.tenant_id=p_tenant_id AND m.role='OWNER'::public."MembershipRole" AND m.is_active;
  IF v_owners<=1 THEN RAISE EXCEPTION 'tenant must retain an active OWNER' USING ERRCODE='23514'; END IF;
 END IF;
 UPDATE public.memberships m SET role=v_next_role::public."MembershipRole",is_active=v_next_active,updated_at=CURRENT_TIMESTAMP WHERE m.id=p_membership_id AND m.tenant_id=p_tenant_id;
 RETURN TRUE;
END $fn$;

CREATE OR REPLACE FUNCTION public.replace_org_membership_shops(
 p_user_id text,p_tenant_id text,p_membership_id text,p_shop_ids text[]
) RETURNS text[] LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE v_actor_role text; v_target_role text; v_found text[];
BEGIN
 PERFORM 1 FROM public.tenants t WHERE t.id=p_tenant_id AND t.status::text='ACTIVE' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'active tenant required' USING ERRCODE='42501'; END IF;
 SELECT m.role::text INTO v_actor_role FROM public.memberships m WHERE m.tenant_id=p_tenant_id AND m.user_id=p_user_id AND m.is_active FOR UPDATE;
 IF v_actor_role NOT IN ('OWNER','ADMIN') OR v_actor_role IS NULL THEN RAISE EXCEPTION 'OWNER or ADMIN required' USING ERRCODE='42501'; END IF;
 SELECT m.role::text INTO v_target_role FROM public.memberships m WHERE m.id=p_membership_id AND m.tenant_id=p_tenant_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'membership not found' USING ERRCODE='P0002'; END IF;
 IF v_target_role='OWNER' AND v_actor_role<>'OWNER' THEN RAISE EXCEPTION 'only OWNER may change another OWNER grants' USING ERRCODE='42501'; END IF;
 SELECT array_agg(s.id ORDER BY s.id) INTO v_found FROM public.shops s WHERE s.tenant_id=p_tenant_id AND s.is_active AND s.id=ANY(COALESCE(p_shop_ids,ARRAY[]::text[]));
 IF COALESCE(cardinality(v_found),0)=0 OR cardinality(v_found)<>(SELECT count(DISTINCT x) FROM unnest(COALESCE(p_shop_ids,ARRAY[]::text[])) x) THEN RAISE EXCEPTION 'one or more shops are outside tenant or inactive' USING ERRCODE='22023'; END IF;
 DELETE FROM public.membership_shops ms WHERE ms.membership_id=p_membership_id;
 INSERT INTO public.membership_shops(id,membership_id,shop_id,created_at) SELECT gen_random_uuid()::text,p_membership_id,x,CURRENT_TIMESTAMP FROM unnest(v_found) x ON CONFLICT(membership_id,shop_id) DO NOTHING;
 RETURN v_found;
END $fn$;

REVOKE ALL ON FUNCTION public.create_org_shop(text,text,text,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.update_org_shop(text,text,text,text,boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.invite_org_member(text,text,text,text,text[],text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.patch_org_membership(text,text,text,text,boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.replace_org_membership_shops(text,text,text,text[]) FROM PUBLIC;
DO $grant$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='restflow_control_plane') THEN RAISE EXCEPTION 'restflow_control_plane role missing'; END IF;
 IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='restflow_control_plane' AND (NOT rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolbypassrls)) THEN RAISE EXCEPTION 'restflow_control_plane role attributes are unsafe'; END IF;
 GRANT USAGE ON SCHEMA public TO restflow_control_plane;
 GRANT EXECUTE ON FUNCTION public.create_org_shop(text,text,text,text,text,text) TO restflow_control_plane;
 GRANT EXECUTE ON FUNCTION public.update_org_shop(text,text,text,text,boolean) TO restflow_control_plane;
 GRANT EXECUTE ON FUNCTION public.invite_org_member(text,text,text,text,text[],text[]) TO restflow_control_plane;
 GRANT EXECUTE ON FUNCTION public.patch_org_membership(text,text,text,text,boolean) TO restflow_control_plane;
 GRANT EXECUTE ON FUNCTION public.replace_org_membership_shops(text,text,text,text[]) TO restflow_control_plane;
END $grant$;

-- Protect the last active OWNER from membership deletion (including user cascades).
CREATE OR REPLACE FUNCTION public.prevent_last_active_owner_delete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE v_owner_count bigint;
BEGIN
 IF OLD.role::text <> 'OWNER' OR OLD.is_active IS NOT TRUE THEN RETURN OLD; END IF;
 -- The tenant-row lock serializes deletes against owner demotion/deactivation.
 PERFORM 1 FROM public.tenants t WHERE t.id=OLD.tenant_id FOR UPDATE;
 IF NOT FOUND THEN RETURN OLD; END IF; -- tenant lifecycle deletion is handled by its own FK cascade
 SELECT count(*) INTO v_owner_count FROM public.memberships m
  WHERE m.tenant_id=OLD.tenant_id AND m.role='OWNER'::public."MembershipRole" AND m.is_active AND m.id<>OLD.id;
 IF v_owner_count=0 THEN RAISE EXCEPTION 'tenant must retain an active OWNER' USING ERRCODE='23514'; END IF;
 RETURN OLD;
END $fn$;
DROP TRIGGER IF EXISTS memberships_prevent_last_owner_delete ON public.memberships;
CREATE TRIGGER memberships_prevent_last_owner_delete
 BEFORE DELETE ON public.memberships FOR EACH ROW
 EXECUTE FUNCTION public.prevent_last_active_owner_delete();

REVOKE ALL ON FUNCTION public.prevent_last_active_owner_delete() FROM PUBLIC;
