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
