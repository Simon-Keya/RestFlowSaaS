# RestFlow SaaS

RestFlow SaaS monorepo.

## Project layout

- `RestFlow/` — NestJS API, Next.js web application, Expo mobile application, Prisma schema and migrations.
- `RestFlowSaaSGo/` — Go operational API and background worker, Go migrations, tests and Dockerfiles.
- `phase1a/` — original tenant-hierarchy SQL and verification artefacts.
- `docs/` — platform-level engineering documentation and historical audit reports.

## Development entry points

- NestJS API: `cd RestFlow/apps/api && npm ci && npm run build`
- Web: `cd RestFlow/apps/web && npm ci && npm run build`
- Mobile: `cd RestFlow/apps/mobile && npm ci && npx tsc --noEmit`
- Go API: `cd RestFlowSaaSGo && go test ./... && go build ./cmd/api`
- Go worker: `cd RestFlowSaaSGo && go build ./cmd/worker`

## Database and tenant security

Database schemas are migration-managed. The Go worker does not create tables at runtime. Apply Prisma migrations from `RestFlow/apps/api/prisma/migrations` and Go SQL migrations from `RestFlowSaaSGo/db/migrations` in their documented order using a controlled migration-owner credential.

The worker uses control-plane RPC functions for durable job lifecycle operations and resolves tenant scope from the durable `BackgroundJob.shop_id` value before opening a tenant-scoped transaction. Do not grant the runtime worker role direct table privileges as a workaround for missing RPC grants.

The existing payment and organization control-plane RPCs also use `restflow_control_plane`. The worker RPC migration currently grants its functions to that role; production should use a dedicated worker login/role and a separately scoped connection before treating role separation as complete. Never enable FORCE ROW LEVEL SECURITY or certify release readiness until least-privilege role tests, RLS tests and the external verification checklist pass.

## CI

The repository-root workflow at `.github/workflows/ci.yml` checks NestJS, web, mobile and Go. Database-backed integration tests require the dedicated disposable PostgreSQL job and are not represented as passed merely because static CI succeeds.

## Engineering documentation

- `RESTFLOW_EXTERNAL_VERIFICATION_CHECKLIST.md`
- `RESTFLOW_FINAL_VERIFICATION_MATRIX.md`
- `RESTFLOW_FINAL_ENGINEERING_COMPLETION_REPORT.md`
- `docs/CONTROL_PLANE_DATABASE_ROLES.md`
- `docs/audit/history/` — chronological historical pass reports
