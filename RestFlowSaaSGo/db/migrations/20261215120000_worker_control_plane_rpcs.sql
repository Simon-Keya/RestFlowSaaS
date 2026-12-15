-- Restricted worker control-plane API. The worker login receives EXECUTE on
-- narrowly-scoped SECURITY DEFINER functions only; it receives no direct table
-- privileges on BackgroundJob, ReconcileMismatch, shops, or tenants.
--
-- Apply only after the migration owner has created the existing worker tables.
CREATE OR REPLACE FUNCTION public.worker_check_schema()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
  SELECT to_regclass('public."BackgroundJob"') IS NOT NULL
     AND to_regclass('public."ReconcileMismatch"') IS NOT NULL
$fn$;

CREATE OR REPLACE FUNCTION public.worker_resolve_job_tenant(p_legacy_shop_id text)
RETURNS TABLE(shop_id text, legacy_shop_id text, tenant_id text, tenant_status text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
  SELECT s.id::text, s.legacy_shop_id::text, s.tenant_id::text, t.status::text
  FROM public.shops s
  JOIN public.tenants t ON t.id = s.tenant_id
  WHERE s.legacy_shop_id = p_legacy_shop_id
    AND s.is_active = TRUE
  LIMIT 1
$fn$;

CREATE OR REPLACE FUNCTION public.worker_enqueue_job(
  p_id text, p_type text, p_shop_id text, p_payload jsonb, p_created_by text
)
RETURNS TABLE(
  id text, type text, shop_id text, payload jsonb, status text,
  progress jsonb, result jsonb, error_message text, created_at timestamptz,
  started_at timestamptz, finished_at timestamptz, created_by text, attempts integer
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
BEGIN
  IF p_shop_id IS NULL OR btrim(p_shop_id) = '' OR p_shop_id = '*' THEN
    RAISE EXCEPTION 'durable explicit shop_id required' USING ERRCODE = '22023';
  END IF;
  IF p_payload ? 'shop_id' AND p_payload->>'shop_id' <> p_shop_id THEN
    RAISE EXCEPTION 'payload shop_id does not match durable shop_id' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.shops s
    JOIN public.tenants t ON t.id = s.tenant_id
    WHERE s.legacy_shop_id = p_shop_id AND s.is_active = TRUE
      AND t.status::text = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'active shop in active tenant required' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  INSERT INTO public."BackgroundJob"(id,type,shop_id,payload,status,created_at,created_by)
  VALUES(p_id,p_type,p_shop_id,COALESCE(p_payload,'{}'::jsonb),'queued',clock_timestamp(),p_created_by)
  RETURNING "BackgroundJob".id, "BackgroundJob".type, "BackgroundJob".shop_id,
    "BackgroundJob".payload, "BackgroundJob".status, "BackgroundJob".progress,
    "BackgroundJob".result, "BackgroundJob".error_message, "BackgroundJob".created_at,
    "BackgroundJob".started_at, "BackgroundJob".finished_at,
    "BackgroundJob".created_by, "BackgroundJob".attempts;
END
$fn$;

CREATE OR REPLACE FUNCTION public.worker_claim_next_job()
RETURNS TABLE(
  id text, type text, shop_id text, payload jsonb, status text,
  progress jsonb, result jsonb, error_message text, created_at timestamptz,
  started_at timestamptz, finished_at timestamptz, created_by text, attempts integer
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
BEGIN
  RETURN QUERY
  WITH candidate AS (
    SELECT j.id FROM public."BackgroundJob" j
    WHERE j.status = 'queued'
      AND j.shop_id IS NOT NULL AND btrim(j.shop_id) <> '' AND j.shop_id <> '*'
      AND (NOT (j.payload ? 'shop_id') OR j.payload->>'shop_id' = j.shop_id)
    ORDER BY j.created_at ASC
    FOR UPDATE SKIP LOCKED
    LIMIT 1
  )
  UPDATE public."BackgroundJob" j
  SET status='running', started_at=clock_timestamp(), attempts=j.attempts+1
  FROM candidate c
  WHERE j.id=c.id
  RETURNING j.id,j.type,j.shop_id,j.payload,j.status,j.progress,j.result,
    j.error_message,j.created_at,j.started_at,j.finished_at,j.created_by,j.attempts;
END
$fn$;

CREATE OR REPLACE FUNCTION public.worker_get_job(p_id text)
RETURNS TABLE(
  id text, type text, shop_id text, payload jsonb, status text,
  progress jsonb, result jsonb, error_message text, created_at timestamptz,
  started_at timestamptz, finished_at timestamptz, created_by text, attempts integer
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
  SELECT j.id,j.type,j.shop_id,j.payload,j.status,j.progress,j.result,
    j.error_message,j.created_at,j.started_at,j.finished_at,j.created_by,j.attempts
  FROM public."BackgroundJob" j WHERE j.id=p_id
$fn$;

CREATE OR REPLACE FUNCTION public.worker_mark_running(p_id text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
DECLARE n integer;
BEGIN
  UPDATE public."BackgroundJob"
  SET status='running',started_at=clock_timestamp(),finished_at=NULL,
      error_message=NULL,attempts=attempts+1
  WHERE id=p_id AND status IN ('queued','failed');
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n=1;
END
$fn$;

CREATE OR REPLACE FUNCTION public.worker_update_progress(p_id text,p_progress jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
DECLARE n integer;
BEGIN
  UPDATE public."BackgroundJob" SET progress=p_progress
  WHERE id=p_id AND status='running';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n=1;
END
$fn$;

CREATE OR REPLACE FUNCTION public.worker_mark_succeeded(p_id text,p_result jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
DECLARE n integer;
BEGIN
  UPDATE public."BackgroundJob"
  SET status='succeeded',result=p_result,finished_at=clock_timestamp(),error_message=NULL
  WHERE id=p_id AND status='running';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n=1;
END
$fn$;

CREATE OR REPLACE FUNCTION public.worker_mark_failed(p_id text,p_error text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
DECLARE n integer;
BEGIN
  UPDATE public."BackgroundJob"
  SET status='failed',error_message=p_error,finished_at=clock_timestamp()
  WHERE id=p_id AND status='running';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n=1;
END
$fn$;

CREATE OR REPLACE FUNCTION public.worker_requeue_job(p_id text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
DECLARE n integer;
BEGIN
  UPDATE public."BackgroundJob"
  SET status='queued',started_at=NULL,finished_at=NULL,error_message=NULL
  WHERE id=p_id AND status IN ('failed','running');
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n=1;
END
$fn$;

DO $grant$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='restflow_worker_control') THEN
    RAISE EXCEPTION 'required role restflow_worker_control is missing';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='restflow_worker_control'
    AND (NOT rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolbypassrls)) THEN
    RAISE EXCEPTION 'restflow_worker_control must be LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS';
  END IF;
  REVOKE ALL ON public."BackgroundJob" FROM restflow_worker_control;
  REVOKE ALL ON public."ReconcileMismatch" FROM restflow_worker_control;
  REVOKE ALL ON public.shops FROM restflow_worker_control;
  REVOKE ALL ON public.tenants FROM restflow_worker_control;
  REVOKE ALL ON public.memberships FROM restflow_worker_control;
  REVOKE ALL ON public.membership_shops FROM restflow_worker_control;
  GRANT USAGE ON SCHEMA public TO restflow_worker_control;
  GRANT EXECUTE ON FUNCTION public.worker_check_schema() TO restflow_worker_control;
  GRANT EXECUTE ON FUNCTION public.worker_resolve_job_tenant(text) TO restflow_worker_control;
  GRANT EXECUTE ON FUNCTION public.worker_enqueue_job(text,text,text,jsonb,text) TO restflow_worker_control;
  GRANT EXECUTE ON FUNCTION public.worker_claim_next_job() TO restflow_worker_control;
  GRANT EXECUTE ON FUNCTION public.worker_get_job(text) TO restflow_worker_control;
  GRANT EXECUTE ON FUNCTION public.worker_mark_running(text) TO restflow_worker_control;
  GRANT EXECUTE ON FUNCTION public.worker_update_progress(text,jsonb) TO restflow_worker_control;
  GRANT EXECUTE ON FUNCTION public.worker_mark_succeeded(text,jsonb) TO restflow_worker_control;
  GRANT EXECUTE ON FUNCTION public.worker_mark_failed(text,text) TO restflow_worker_control;
  GRANT EXECUTE ON FUNCTION public.worker_requeue_job(text) TO restflow_worker_control;
END
$grant$;

REVOKE ALL ON FUNCTION public.worker_check_schema() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worker_resolve_job_tenant(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worker_enqueue_job(text,text,text,jsonb,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worker_claim_next_job() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worker_get_job(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worker_mark_running(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worker_update_progress(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worker_mark_succeeded(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worker_mark_failed(text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worker_requeue_job(text) FROM PUBLIC;
