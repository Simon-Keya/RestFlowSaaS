# RestFlow — Fourteenth-Pass Implementation Report

Date: 2026-12-08

## Scope

This pass continues from the thirteenth-pass archive. It does not certify production readiness and does not activate RLS.

## Implemented

### 1. Traceability queries now use trusted tenant transactions

- `TraceService.search` and `TraceService.forItem` require request-local trusted shop scope.
- All trace event, stock projection, and catalogue resolution queries now use the transaction-local Prisma client.
- The search helper that resolves item IDs executes inside the same scoped transaction as the event search.
- Added focused tests for missing-scope rejection and transaction-local scope establishment.

### 2. Recipe costing tenant transaction adoption

- `RecipeCostingService.computeBatchCost`, `getItemUnitCost`, and `getItemUnitCosts` now require trusted request-local shop scope.
- Inventory projection, receipt-history, and item lookups execute through the transaction-local Prisma client.
- Nested unit-cost lookups reuse the existing AsyncLocalStorage transaction rather than opening nested transactions.
- Added tests for fail-closed access and scoped WAC fallback reads.

### 3. Go event-store related event atomicity

- Added `RelatedEventInput` to the Go event-store append contract.
- Related events are inserted in the same PostgreSQL transaction as their parent event.
- Related-event shop identifiers are checked against the parent event's trusted shop; both `shop_id` and `shopId` overrides are rejected.
- Related-event idempotency is checked inside the transaction.
- Related event projections execute inside the same transaction; any insert/projection failure rolls back the parent event, related event, physical stock mutation, and projection changes.
- M-Pesa success callback now appends `mpesa_callback_processed` and `order_payment_updated` as one atomic EventStore operation. The previous second append error was ignored; that split-brain risk is removed.
- Added unit tests for related-event shop binding and cross-shop rejection.

### 4. Go worker control-plane boundary hardening

- Worker schema startup no longer creates tables using runtime worker credentials. `EnsureSchema` now verifies migration-managed tables exist; missing migrations fail startup.
- Tenant-scoped job enqueue now requires validated server-side tenant scope matching the explicit shop.
- Job `MarkRunning` now requires tenant context and constrains updates by both job ID and durable shop ID.
- Job requeue resolves the durable shop from the persisted job, resolves an active system tenant scope, and updates only that shop's failed/succeeded job.
- `RunOne` refuses statuses other than queued/failed, resolves the job's active tenant scope before execution, and performs a tenant-scoped status transition.
- Queue claiming remains a narrowly defined control-plane operation and only claims jobs with a durable non-null shop ID.
- CLI enqueue and projection-rebuild commands now resolve the active shop to a system scope before enqueue.

### 5. Offline queue data preservation

- Corrupt AsyncStorage queue JSON no longer silently becomes an empty queue. The original stored value is preserved and an explicit error is raised.
- Malformed individual entries are retained as `needs_review` records instead of being silently filtered.
- Retry exhaustion now copies the action to dead-letter storage before removing it from the active queue. Since AsyncStorage has no multi-key transaction, this intentionally prefers a recoverable duplicate after a crash over permanent loss of an unsynchronized action.
- Dead-letter insertion is idempotent by action ID.

### 6. Direct-access inventory reconciled

- Regenerated `RESTFLOW_DIRECT_DATABASE_ACCESS_REMAINING_INVENTORY.txt` against the current source.
- Current NestJS scan: 180 textual direct `this.prisma.<model>.<operation>` references across 31 non-test files. These are candidates, not 185 proven unsafe calls; bootstrap/global and transaction-helper cases require method-level classification.
- Go direct pool access is concentrated in auth bootstrap, tenant resolver, payment callback resolution, EventStore's manually scoped append transaction, and worker control-plane/resolver operations. Tenant-facing worker enqueue/status mutations now use tenant transactions.
- RLS remains dormant because bootstrap/provider/worker connection-role separation and the remaining NestJS tenant-owned callsites are not complete.

## Verification performed

- TypeScript syntax transpilation: 312 API/mobile `.ts` and `.tsx` files passed with zero syntax diagnostics. This is syntax-only and is not semantic type checking.
- Go formatting/parser check: `gofmt -d` across all Go source files produced no formatting differences and parsed the files successfully.
- Go unit/integration test attempt: `go test ./internal/eventstore ./internal/payments ./internal/tenant ./internal/tenantdb` was blocked because required modules (`pgx/v5`, `google/uuid`, `shopspring/decimal`) could not be downloaded; DNS/network access to `proxy.golang.org` failed.
- No `psql`, Docker, or PostgreSQL service is available. Database migrations, RLS, integration, and concurrency tests were not run.
- NestJS Jest and semantic build remain blocked by missing `node_modules` and generated Prisma Client.

## Remaining internal engineering work

- Migrate and classify remaining NestJS tenant-owned Prisma operations in kitchen, menu, POS, production, recipe, refill, waste, variance, users, payment, and supporting services.
- Replace/segregate bootstrap and control-plane database access with dedicated least-privilege roles or narrowly scoped security-definer resolvers before RLS activation.
- Finish Go authentication and provider callback resolver role separation; direct pool access is not automatically safe merely because it is a bootstrap path.
- Complete workflow-level atomicity review across Go and NestJS multi-statement services.
- Finish subscription lifecycle edge cases, scheduled billing dispatch, dunning automation, refund/reversal allocation and provider reconciliation.
- Complete Go/NestJS route and workflow behavioural parity tests.
- Replace AsyncStorage with a transactional durable outbox where supported; implement domain-specific conflict resolution for stock, price, shift, revoked access, and uncertain payment states.
- Complete reporting and SaaS administration end-to-end verification.
- Run database-backed integration, security, concurrency, migration and RLS negative tests.
- Activate RLS only after every prerequisite is satisfied.

## Release status

**NOT RELEASE CERTIFIED.** This pass closes specific event atomicity, worker transition, trace query scope, and offline data-preservation gaps. It does not close the full remaining internal work inventory. RLS is deliberately inactive.
