# RestFlow Twelfth-Pass Implementation Report

Date: 2026-12-08

## Scope of this pass

This pass extends trusted tenant context propagation, event-store enforcement, provider callback scope resolution, and worker transaction isolation. It does not certify the platform for release.

## Implemented

### NestJS request scope propagation

- Added `TenantScopeContext` backed by Node `AsyncLocalStorage`.
- Added request middleware to create a distinct scope store for every HTTP request.
- `ShopScopeGuard` writes the verified membership/tenant/shop tuple into the request-local store only after checking active membership, active tenant, and branch grant.
- `EventStoreService` now resolves scope from an explicit trusted `tenant_scope` or the request-local context, validates that the event shop matches it, establishes transaction-local PostgreSQL settings, and uses scoped projection refresh and idempotency race lookup.
- `IdempotencyService` now automatically uses the request-local scope when an explicit scope is not supplied and rejects shop mismatch.
- Added concurrent asynchronous isolation tests for request-local scope.

### NestJS payment and import paths

- Payment initiation endpoints now receive the trusted scope from `TenantDbScope`.
- Order-in-shop validation and payment idempotency checks execute in tenant-scoped transactions.
- M-Pesa initiation and Stripe PaymentIntent creation append events with explicit tenant scope.
- Provider callbacks resolve an active shop and active tenant from the persisted payment record, create a system-only scope, and use it for idempotency and event writes.
- Excel import jobs resolve the shop/tenant server-side and pass a system-only scope into every event append.

### Go event store

- Event append requires a validated tenant context and rejects payload shop mismatch.
- Transaction-local settings are established before event/idempotency/projection operations.
- Idempotency lookup, event-by-ID lookup, shop/type event queries, projection-rebuild queries, and event counts use tenant transactions.
- Wildcard/global event history/count queries are rejected by tenant-facing rebuild APIs.
- Added tests for missing scope, mismatched shop, and valid scope.

### Go provider callbacks

- Added a server-side system-shop resolver that validates active shop and tenant state before creating a worker/provider context.
- M-Pesa callback secret comparison uses constant-time comparison.
- Successful M-Pesa callbacks require matching amount and a receipt number; callback receipt reuse checks fail closed on database errors.
- M-Pesa callback metadata extraction is covered by unit tests.
- Stripe webhook signature verification remains mandatory; verified metadata is resolved against an active shop before event append.
- M-Pesa callback secret is no longer accepted from a URL query parameter in the Go handler; it must be provided in a supported header.

### Go background workers

- Tenant-scoped jobs now require a durable `BackgroundJob.shop_id` column; a payload-only shop identifier is insufficient.
- Workers resolve active shop/tenant scope from the durable job column and attach a system-only tenant context.
- Expiry candidate reads and projection updates use tenant transactions.
- Report queries use tenant transactions, validate report type/date ranges, cap row counts, and sanitize generated file names.
- Reconciliation reads/writes use one tenant transaction.
- Variance and consumption reads/updates use tenant transactions.
- Projection rebuild event reads/counts and per-event projection updates use tenant transactions; global/wildcard projection clearing is rejected.
- Worker progress, success, and failure updates are constrained to the current scoped shop.

## Verification performed

- `gofmt` completed on all modified Go files.
- Go unit tests were attempted for eventstore, tenant, tenantdb, worker, and payment packages. They could not compile because required modules were not present in the local module cache and network access to `proxy.golang.org` failed with DNS/connection errors.
- TypeScript `transpileModule` syntax checks passed for all modified NestJS files in this pass. This is syntax transpilation, not semantic type checking or a Nest build.
- PostgreSQL integration, migration execution, concurrency testing, and RLS negative tests were not possible because no PostgreSQL test instance is connected.
- RLS policies remain deliberately dormant. A source scan found no `ENABLE ROW LEVEL SECURITY` or `FORCE ROW LEVEL SECURITY` statements in the current migration source directories.

## Remaining internal engineering work

1. Migrate remaining direct Prisma/pool database access paths to trusted tenant transactions. Event-store and idempotency propagation is not equivalent to full repository/service adoption.
2. Replace the narrow but currently privileged provider callback bootstrap lookups with a dedicated least-privilege resolver/inbox design and durable provider receipt uniqueness.
3. Complete Stripe amount/currency/order verification in Go and provider lifecycle reconciliation in both backends.
4. Complete physical finished-goods movement ledger, cross-service batch mutation integration, and database-backed concurrency tests.
5. Complete recurring subscription invoices, retries/dunning, cancellation/reactivation, provider webhook inbox, and reconciliation.
6. Complete full Go/NestJS route and workflow behavioural parity.
7. Complete offline POS durable outbox replay, authorization, deterministic conflicts, and recovery UI.
8. Complete reporting/SaaS admin/business workflow end-to-end verification.
9. Run full semantic builds, integration, concurrency, security, migration, and RLS tests in a provisioned environment.
10. Activate RLS only after every application and worker access path is adopted and verified with non-owner runtime roles.

## Release status

**NOT RELEASE CERTIFIED.** This pass materially improves tenant-scope propagation but leaves internal access paths and major product workflows incomplete. External infrastructure checks are not the only remaining work.

### Offline POS/outbox and policy coverage follow-up

- Mobile outbox records now receive a persisted idempotency key even when the calling feature did not supply one.
- HTTP 409, 400, 403, 404, and 422 responses are preserved as `needs_review` instead of being blindly retried or discarded. Operators can explicitly return a reviewed item to the pending queue; automatic replay skips review-required records.
- Sync status exposes a needs-review count.
- Nest bulk acknowledgement validates batch size, stable client IDs, duplicate IDs, allowed modules/methods, same-origin paths, payload shape, and trusted selected-shop context. Its audit payload is deterministic across retries.
- Go bulk sync now records only `client_sync_ack` events. It no longer accepts arbitrary client event types as domain writes; business operations must replay through their domain endpoints.
- Added a policy-coverage migration that defines shop/tenant policies for all current public base tables with `shop_id` or `tenant_id`, plus a verification SQL script. This still does not enable RLS. The global worker claim/enqueue path will require a dedicated least-privilege control-plane role before BackgroundJob RLS can be activated.

### Additional remaining offline work

The mobile outbox is still AsyncStorage-based and needs device-level crash/restart, storage exhaustion, multi-process, and real network interruption tests. The operator review experience is exposed through store/hook state but a complete in-app conflict-resolution screen and server-authoritative reconciliation flow remain to be completed. Offline POS must still be tested against real concurrent stock/payment conditions.

### Go business-service transaction adoption expansion

- Added fail-closed `tenantdb.Query`, `tenantdb.QueryRow`, `tenantdb.Exec`, and `tenantdb.Begin` helpers. Single-statement calls get their own transaction-local scope; callers needing atomic multi-statement work use `Begin`/`WithTenantTx`.
- Migrated direct pool operations in the Go business-service packages for approvals, consumption, costing, dashboard, finished goods, inventory, kitchen, menu, POS, production, receiving, recipes, traceability, variance, and waste, plus tenant-scoped user administration.
- Current source scan shows 131 tenantdb helper usages across 23 Go files. Remaining direct pool calls are concentrated in intentionally privileged bootstrap/control-plane paths: authentication/login/onboarding, tenant membership and system-shop resolution, provider callback lookup/receipt uniqueness, durable worker queue claim/enqueue/control-plane operations, and the event store's own scoped append transaction.
- Added tests asserting the generic tenantdb statement helpers reject missing tenant context before attempting database access.

This is not proof that every service's multi-statement business workflow is atomic. Each workflow still requires transaction-boundary review and integration tests. Provider callback bootstrap and worker control-plane database roles also require least-privilege design before RLS activation.

### Finished-goods physical batch ledger

- Added an append-only `FinishedGoodMovement` ledger for receipt, adjustment, and waste movements, with shop, batch, item, signed quantity, unit cost, reference event, actor, and unique idempotency key.
- NestJS EventStore now writes physical batch movements in the same transaction as the parent event and batch quantity mutation.
- Go EventStore now locks the selected batch, prevents negative remaining quantity, updates/creates physical batches for receipt/adjustment events, and inserts the corresponding movement in the same transaction.
- Go finished-goods request DTOs now accept `batch_number` and `expiry_date`, align adjustment quantity field names with the Nest API, and use deterministic mobile-compatible idempotency keys.
- Added/updated SQL migrations for the batch and movement tables with non-negative quantity and cost constraints, unique batch identity, movement idempotency, indexes, and dormant shop policies.

Still pending: run real PostgreSQL migrations, add DB-backed concurrent adjustment/receipt tests, verify all other batch mutation paths use the same ledger, and reconcile batch totals against projections and events.

### Finished-goods POS consumption

- POS `stock_deductions` now consume finished-good batches when the deducted SKU has physical finished-good lots.
- Both backends lock all relevant lots in deterministic FEFO order, verify the aggregate available physical quantity, decrement the lots, and append negative `SALE` movements in the same transaction as the POS event.
- Items without finished-good lots continue through the existing inventory/recipe path; once a SKU has finished-good lots, insufficient physical quantity rejects the POS sale instead of falling back to an aggregate-only stock value.
- Item IDs are processed in deterministic order in NestJS to reduce deadlock risk. Go also serializes shop inventory-affecting event writes with its shop advisory lock.
- Movement constraints now permit `SALE` as a negative movement and preserve append-only semantics.

Database-backed concurrent POS sale tests remain required before this is certified.

### NestJS EventStore and idempotency fail-closed enforcement

- EventStore now rejects every write without a trusted request/worker scope and rejects any payload shop that differs from that scope. The prior unscoped idempotency fast path and unscoped projection fallback have been removed.
- IdempotencyService now rejects checks/enforcement without a trusted scope and always performs the lookup in a scoped transaction.
- Added focused unit specs for missing scope and cross-shop mismatch rejection.
- Notification recipient membership lookup now uses the trusted tenant transaction and explicit tenant ID.

### Payment amount authority and verification follow-up

- NestJS and Go payment initiation now verify the order in the trusted selected shop and compare the requested amount with the persisted POS event total before contacting the provider.
- M-Pesa initiation is restricted to whole-KES order totals because the provider STK amount is an integer; callback success must match the initiated amount, expected phone, and a non-reused receipt.
- Stripe amount conversion now uses currency minor units (two decimals except zero-decimal JPY), and provider callback verification compares the persisted intent amount, currency, shop, and order.
- Go Stripe requests now use URL-encoded form values, a bounded HTTP client, and reject missing production secret configuration.
- Added unit coverage for Stripe minor-unit conversion and M-Pesa callback metadata/phone validation.
