# RestFlow — Eighteenth-Pass Implementation Report

Date: 2026-12-10

## Source baseline and scope

This pass continues from the exact `RESTFLOW_SEVENTEENTH_PASS_CODEBASE.zip` artifact. It focuses on Go background-worker isolation and control-plane credential separation. It does not complete the full remaining engineering programme and does not certify release readiness.

## Implemented in this pass

### 1. Trusted per-job tenant scope

- Worker execution now requires a durable `BackgroundJob.shop_id`; payload-only and wildcard shop scopes are rejected.
- The worker resolves the durable legacy shop ID against `shops` and `tenants` using the separate control-plane pool.
- Scope resolution requires an active shop and ACTIVE tenant. Internal shop ID and tenant ID are read from the database, never accepted from job payload.
- The worker creates a server-owned `SYSTEM_WORKER` tenant context and opens a transaction through `tenantdb.WithTenantTx`, which sets transaction-local user, tenant, legacy shop, internal shop, membership and role settings.
- Every tenant worker handler (expiry, report, reconcile, variance, rebuild) rejects direct invocation without the active tenant transaction.

### 2. Transaction-aware worker data access

- Added transaction context propagation and `tenantdb.ExecutorFor`; tenant-sensitive handler queries use the active pgx transaction rather than borrowing a second pool connection.
- Expiry, report, reconcile and variance queries/writes now use the active transaction executor.
- Rebuild event reads use the active tenant transaction; each projection replay update uses a dedicated tenant transaction and retains per-event atomicity.
- Projection clearing is restricted to the current explicit shop; wildcard/unscoped deletion is rejected.
- Go EventStore append now applies transaction-local tenant settings before protected event insertion and projection work.

### 3. Control-plane separation for the Go worker

- Added `NewControlPlanePool`, backed by `CONTROL_DATABASE_URL` in production. Production startup fails if the separate credential is absent; development can continue using the existing local database URL.
- Durable job queue reads/writes and trusted shop/tenant resolution use the control-plane pool; operational data handlers use the tenant data pool.
- Production worker startup checks that worker tables exist and does not run DDL. Development retains `EnsureSchema` for convenience.
- Added a Render background-worker service definition with separate `DATABASE_URL` and `CONTROL_DATABASE_URL` secrets.
- Updated worker operations documentation with required credentials and least-privilege expectations.

## Validation

- `gofmt` completed for all changed Go files; `gofmt -d` produced no differences.
- `go test ./internal/tenantdb ./internal/worker ./internal/eventstore` was attempted and BLOCKED because this environment cannot resolve/reach `proxy.golang.org` to download the pinned Go modules. This is an environment limitation, not a passing test result.
- No PostgreSQL instance/credentials were available; tenant resolution, job execution, rollback, RLS policies and cross-tenant negative tests were not run.
- No production Render environment was changed. The Render YAML is source configuration only.

## Remaining work — still not complete

- NestJS: method-by-method review and migration of remaining tenant-owned Prisma paths. The 228 direct model-operation matches remain candidates requiring classification; this pass did not reduce that inventory.
- Go API: method-level tenant transaction adoption outside the worker package, including public provider callbacks and every service path.
- Worker: `BackgroundJob` queue and hierarchy lookups are separated, but production credentials/role grants must be provisioned and validated. All job status transitions should be reconciled against transaction commit outcomes; the current handlers still persist progress/result via the control-plane store during execution.
- EventStore: the worker path has a trusted tenant scope, but the general Go API fast-path/idempotency reads and every non-worker call path still require a complete method-level RLS/transaction review.
- Finished goods: enforce physical quantity invariants for production, adjustment, reversal, transfer, waste and all other mutation paths.
- Payments: verify public Stripe/M-Pesa callback signatures, idempotency, tenant mapping, replay protection, provider reconciliation and lifecycle transitions.
- Billing: recurring invoices, payment allocation, refunds, reversals, dunning and provider synchronization.
- Go/Nest parity: complete route/domain parity matrix and executable contract tests.
- Offline POS: durable outbox, idempotent replay, device authorization, retry/backoff, conflict detection and resolution UX.
- Reporting and SaaS administration: verify all operational reports, platform admin controls, subscription lifecycle and audit coverage.
- Database-backed integration, tenant-isolation, security, concurrency, webhook and RLS negative tests.
- Control plane: separately credential NestJS scheduler/auth/membership/migrations and other platform-level operations; the worker separation here is not whole-platform separation.
- RLS remains inactive until all tenant data paths and privileged roles are reviewed and verified.

## Release decision

**NOT RELEASE CERTIFIED.** No claim is made that all remaining engineering work is complete. Do not enable FORCE RLS or deploy based only on this pass. External database/credential setup and live provider verification remain unperformed, but substantial internal implementation work also remains.
