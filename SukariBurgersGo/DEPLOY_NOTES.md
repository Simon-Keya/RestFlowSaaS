# SukariBurgersGo / RestFlow Go API

The Go API now requires tenant hierarchy enforcement in every environment. There is no `TENANT_STRICT=false` compatibility mode in the application startup path.

## Required first-deployment configuration

- `DATABASE_URL` — PostgreSQL connection string
- `JWT_SECRET` — strong secret shared with NestJS while both APIs issue/verify tokens
- `CORS_ORIGIN` — explicit comma-separated web/mobile origins; avoid wildcard in production
- `PORT` — hosting platform port

## Database prerequisites

Apply the tenant hierarchy migration and verify `tenants`, `shops`, `memberships`, and `membership_shops` before serving authenticated operational requests. New registration creates an isolated tenant, main branch, owner membership and membership-shop grant.

Every operational request requires an explicit selected branch. Go clients may select a branch through `X-Shop-ID`; the backend validates the authenticated user's membership before accepting it.

Health checks: `/health/live` and `/health/ready`.

See `RESTFLOW_FIRST_DEPLOYMENT_RUNBOOK.md` at the bundle root.

## Control-plane database credential (required in production)

Set `CONTROL_DATABASE_URL` for both the Go API and worker, and for the NestJS API. It must be a separately provisioned least-privilege PostgreSQL role, not a copy of `DATABASE_URL`, not a superuser, and not a `BYPASSRLS` role. Apply Prisma migration `20261210120000_payment_control_plane_rpcs` (or the matching SQL file under `db/migrations`) after provisioning the `restflow_control_plane` role. See `../docs/CONTROL_PLANE_DATABASE_ROLES.md` for the RPC grants and smoke test. The services intentionally fail startup in production when the control-plane URL is missing or exactly duplicates `DATABASE_URL`. Provision the role before applying the migration; the migration now fails if the role is absent rather than silently skipping grants.
