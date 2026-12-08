# RestFlow — Seventeenth-Pass Implementation Report

Date: 2026-12-08

## Scope

The available prior ZIP contained a ninth-pass engineering report and did not contain the previously described sixteenth-pass report/source changes. To avoid claiming changes that were not present in the actual archive, this pass was applied to the source snapshot that was available and verified. This pass implements request/job tenant context propagation for the NestJS API, transaction-local FEFO projection operations, and a tenant-scoped expiry worker. It does not certify the platform or activate RLS.

## Implemented

### 1. Request-local trusted tenant context

- Added `TenantScopeContext` using Node `AsyncLocalStorage`.
- Added `TenantScopeInterceptor`, which runs request handlers inside the tenant scope attached by `ShopScopeGuard` after membership and shop authorization.
- Registered the interceptor globally. Public/unguarded routes without a trusted scope remain outside tenant ALS; tenant-owned services must reject missing scope.
- Added focused interceptor tests for context propagation, unscoped routes, and incomplete scope rejection.

### 2. FEFO and projection transaction integrity

- FEFO database reads/writes now require trusted tenant scope and execute using transaction-local Prisma clients with transaction-local PostgreSQL tenant settings.
- Nested FEFO calls reuse the active transaction, including WAC reads, lot seeding, batch allocation, movement creation, and nearest-expiry refresh.
- Projection processing now uses `AsyncLocalStorage` for its active Prisma transaction client. This removes the previous mutable instance field that could be overwritten by concurrent projection requests.
- A projection event now runs its multi-statement projection and physical batch work in one tenant-scoped transaction.
- FEFO batch allocation still locks candidate batches with `FOR UPDATE`, rejects insufficient stock before mutation unless partial consumption is explicitly allowed, and records per-batch movements while valuing consumption using WAC.
- Added FEFO tests for missing/mismatched scope, FEFO allocation, insufficient stock, and WAC valuation. Tests are authored but not executed in this environment.

### 3. Event store RLS preparation

- Event append now requires request-local trusted scope matching the event shop.
- Idempotency pre-check and duplicate-race lookup run inside tenant-scoped transactions.
- Event insertion transaction sets transaction-local user, tenant, shop, internal-shop, membership, and role settings before protected reads/writes.
- Event read methods require trusted tenant scope and constrain results to the active shop.
- Projection updates are invoked within the request's trusted tenant context; projection failure remains logged after durable event commit, preserving the existing rebuild/retry boundary.

### 4. NestJS expiry worker scope

- Scheduler jobs now carry the selected shop's internal ID and tenant ID in addition to legacy shop ID.
- Expiry worker opens a transaction with a dedicated system-worker scope, verifies that the supplied internal shop, legacy shop, tenant, and active status still match, then performs batch and projection reads/writes through the scoped transaction client.
- Job payload identity is not accepted without database verification.
- Full projection rebuild remains deliberately disabled because the existing replay path can mutate physical stock.

## Verification

- TypeScript/TSX syntax transpilation: 664 application source files, zero syntax diagnostics. This is syntax-only; it is not semantic type checking or Nest compilation.
- Go formatting: all Go files formatted; subsequent `gofmt -d` is expected to be empty.
- `go test ./internal/tenant ./internal/tenantdb`: BLOCKED because the Go module proxy is unreachable while downloading `github.com/jackc/pgx/v5@v5.11.0`.
- Nest build/Jest: NOT RUN because `RestFlow/apps/api/node_modules` is absent and Prisma Client is not generated in this environment.
- PostgreSQL-backed integration, RLS, concurrency, and worker tests: NOT RUN; no test database is available.

## Remaining internal engineering work

- Finish method-level review/migration of remaining NestJS direct Prisma calls. Current direct textual scan: 228 `this.prisma.<model>.<operation>` references across 37 non-test API files. This is a candidate scan, not a vulnerability count; review each call path and distinguish control-plane, auth, and tenant-owned access.
- EventStore and projection are now tenant-scoped for request-originated operations. Public provider callbacks and non-HTTP invocations must explicitly resolve and establish trusted shop/tenant scope before calling tenant-owned services.
- Finish all remaining background workers (Go and Nest) with per-job scope resolution and tenant transactions. The Nest expiry sweep is the only worker migrated in this pass.
- Go worker store, expiry, report, reconcile, variance, and rebuild paths still need job-specific trusted scope and transaction-aware query executors. Do not enable RLS until complete.
- Finish Go API service method-level transaction adoption and multi-statement atomicity review.
- Complete physical finished-goods quantity enforcement across every production, adjustment, reversal, and transfer path.
- Finish recurring subscription invoicing, payment allocation/reversal/refund, dunning, Stripe/M-Pesa callback verification, and provider synchronization.
- Complete Go/Nest behavioural parity and contract tests.
- Complete offline POS durable outbox, idempotent replay, device authorization, and domain conflict resolution.
- Complete reporting, SaaS administration, operational workflows, and end-to-end verification.
- Run database-backed integration, concurrency, tenant-isolation, webhook, and RLS negative tests.
- Separate privileged control-plane database access (e.g. scheduler tenant enumeration, auth/membership resolution, migrations) from tenant-scoped app access. Existing RLS policies must not be applied to the current app DB role until this is designed and tested.

## RLS and release decision

RLS remains inactive in deployment. The migration files are not evidence that RLS is ready to enable. The current app still has unscoped control-plane paths and incomplete Go worker adoption; FORCE RLS could break legitimate system operations or expose unsafe bypasses if applied prematurely.

**Release status: NOT RELEASE CERTIFIED.**
