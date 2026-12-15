# RestFlow control-plane database access

## Purpose

The API and worker now support a separately credentialed control-plane connection. It is used for operations that must identify a tenant before a tenant transaction exists (currently provider callback lookup and subscription membership/plan administration). The tenant application connection remains the only connection used for tenant-owned operational writes.

## Required production credentials

- `DATABASE_URL`: tenant application role. It must not be a superuser, table owner, or `BYPASSRLS` role. It is used for tenant-scoped application work.
- `CONTROL_DATABASE_URL`: API/payment control-plane role. Do not point this at the application URL in production.
- `WORKER_CONTROL_DATABASE_URL`: separate worker-only control-plane role used only by the background worker. It must differ from both other URLs in production.

Both Go API and Go worker fail closed at startup in production when `CONTROL_DATABASE_URL` is missing or exactly duplicates `DATABASE_URL`. NestJS `ControlPrismaService` enforces the same checks. These checks catch accidental URL reuse; they do not prove that two different URLs map to different PostgreSQL roles, so verify the connected role and its grants with the smoke test.

## Provider callback RPC grants

Migration `20261210120000_payment_control_plane_rpcs` adds two narrowly scoped `SECURITY DEFINER` functions:

- `public.resolve_payment_callback_tenant(text)` resolves an active shop, tenant, and one active membership for a stored legacy shop ID.
- `public.find_mpesa_stk_initiation(text)` returns only the matching M-Pesa initiation event ID, shop ID, payload, and creation time for an exact checkout request ID.
- `public.resolve_tenant_billing_admin(text, text)` checks one user/tenant membership and returns only the role and tenant display/status fields needed by the billing gate.

The migration revokes default `PUBLIC` execution and grants `EXECUTE` to `restflow_control_plane`. It now fails loudly if that role does not exist or is not a LOGIN / NOINHERIT / NOSUPERUSER / NOCREATEDB / NOCREATEROLE / NOBYPASSRLS role, rather than silently completing with an unsafe or unusable configuration. Provision the role before applying the migration. The role does not need broad `SELECT` grants on `shops`, `tenants`, `memberships`, `membership_shops`, or `Event` for these lookups. It receives `SELECT` on the global `billing_plans` catalogue only; subscription and invoice records continue through the tenant-scoped application transaction.

Example role provisioning (adapt password management to the deployment secret manager):

```sql
CREATE ROLE restflow_control_plane LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
GRANT CONNECT ON DATABASE restflow TO restflow_control_plane;
GRANT USAGE ON SCHEMA public TO restflow_control_plane;
GRANT EXECUTE ON FUNCTION public.resolve_payment_callback_tenant(text) TO restflow_control_plane;
GRANT EXECUTE ON FUNCTION public.find_mpesa_stk_initiation(text) TO restflow_control_plane;
GRANT EXECUTE ON FUNCTION public.resolve_tenant_billing_admin(text, text) TO restflow_control_plane;
GRANT SELECT ON TABLE public.billing_plans TO restflow_control_plane;
```

The function owner must be a tightly controlled migration/database-owner role that can read the underlying tables. Keep the function bodies' fixed `search_path`, review any future edits, and do not grant the control role table ownership or `BYPASSRLS`. The functions intentionally return only the columns needed by the callback workflow.

## Remaining separation work

This is not yet a complete control-plane split. The NestJS shop-scope guard, authentication, tenant administration, billing plan lookups, scheduled jobs, and other hierarchy/provider workflows still require a full method-by-method access inventory and migration to explicit tenant transactions or narrowly scoped control-plane functions. Do not enable `FORCE ROW LEVEL SECURITY` until those paths are migrated and tested with the real least-privilege roles.
