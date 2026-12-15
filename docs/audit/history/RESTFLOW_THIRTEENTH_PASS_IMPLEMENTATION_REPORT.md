# RestFlow — Thirteenth-Pass Implementation Report

Date: 2026-12-08

## Scope

This pass extends the current twelfth-pass archive. It does not certify production readiness and does not activate RLS.

## Implemented in this pass

### Approval transaction integrity

- `EventStoreService.appendEvent` now accepts generic related domain events and a source-event update.
- Related events, source-event approval/rejection mutation, and the parent decision event are persisted in the same Prisma transaction.
- Projection updates run for the parent and related events after commit under the same trusted tenant scope.
- `ApprovalsService` now requires request-local trusted shop scope for pending/history/detail reads.
- Approval and rejection reads execute inside `withTenantDatabaseScope`.
- Approval decisions no longer mutate the source event in one transaction and swallow a later audit-event failure.
- Rejected receiving records now append `receive_voided` atomically with the rejection event and source-event decision.
- Added focused tests for fail-closed scope and atomic rejected-receipt event construction. Jest has not run in this environment.

### Subscription billing lifecycle expansion

- Added tenant subscription scheduling fields: `next_invoice_at`, `grace_ends_at`, and `cancelled_at`.
- Added invoice fields: durable invoice number, Stripe invoice ID, due date, retry count, and last attempt timestamp.
- Added `BillingPaymentAllocation` with provider-reference uniqueness and tenant/invoice indexing.
- Added `BillingWebhookEvent` as a durable, unique provider-event inbox.
- Added migration `20261208161000_billing_lifecycle` with invoice backfill, allocation/inbox tables, constraints, indexes, and dormant fail-closed tenant policy definitions.
- Billing tenant operations now require the authenticated request's `TenantScopeContext` and use `withTenantDatabaseScope` for membership checks, subscription reads, status changes, portal customer lookup, and entitlement reads.
- Added recurring invoice creation for a server-resolved `SYSTEM` scope. Stripe invoice item and invoice calls use stable provider idempotency keys; internal invoice persistence commits before external provider calls.
- Added dunning retry logic for due Stripe invoices and grace-period suspension after expiry.
- Added signed Stripe billing webhook handling with a durable inbox, duplicate delivery claiming, tenant resolution from persisted invoice/subscription records, invoice amount/currency checks, payment-reference conflict checks, allocation totals, and subscription state synchronization.
- Added a public Stripe billing webhook endpoint using the raw request body.

Important limitations:
- The recurring invoice and dunning methods are implemented but are not yet connected to a secure scheduled control-plane dispatcher. Do not assume recurring invoicing runs automatically.
- The webhook's initial inbox write and persisted invoice/subscription/shop resolution still use the current Prisma connection before a tenant scope exists. A dedicated least-privilege webhook resolver/inbox role or equivalent secured database function is required before RLS activation.
- Provider invoice amount/currency semantics, tax treatment, payment-method configuration, and Stripe retries need test-account verification.
- Subscription renewal cancellation and a complete non-Stripe billing collection lifecycle are not complete.

### Offline POS operator conflict review

- Added `OfflineSyncScreen` to the mobile application.
- The screen lists queued actions, shows their module, endpoint, method, timestamps, retries, payload, and last error.
- `needs_review` actions are visually distinguished and can be explicitly returned to the retry queue after operator confirmation.
- Added navigation from the Profile screen and a typed `OfflineSync` route.

Limitations:
- Queue persistence remains AsyncStorage-based; it is not a transactional SQLite outbox.
- The operator screen enables review/retry but does not implement domain-specific resolution for stale price, stock conflict, shift closure, revoked access, or payment uncertainty.
- Device crash/restart, storage exhaustion, and multi-process durability tests remain outstanding.

## Verification performed

- TypeScript `transpileModule` syntax checks passed for 18 modified/new API and mobile files, including EventStore, Approvals, Billing, controller, tests, and offline UI/navigation.
- Full `tsc --noEmit` was attempted for the Nest API but is blocked by missing `node_modules`, `@nestjs/*`, generated Prisma Client, Jest types, and Node type packages. The command reports missing dependency/type declarations; it is not a passing semantic build.
- Go tests were attempted with `GOTOOLCHAIN=local GOPROXY=off` for tenant, tenantdb, eventstore, worker, and payments. They are blocked because required modules are not in the local cache and network downloads are unavailable.
- No `prisma` CLI, `psql`, or PostgreSQL server is available. Schema validation, migration execution, database integration tests, and RLS tests were not run.
- RLS remains dormant; no `ENABLE ROW LEVEL SECURITY` or `FORCE ROW LEVEL SECURITY` statement was added.

## Current source-scan observations

- NestJS source still has direct Prisma references across 41 non-spec TypeScript files (266 textual callsites including helper-client references). This is a candidate count, not a claim that all are unsafe; each query still needs method-level classification and migration.
- Go has 18 remaining direct pool callsites across five internal files, concentrated in authentication/bootstrap, worker control-plane, tenant resolver, payment callback resolution, and EventStore append internals. Some are intentionally global but require dedicated least-privilege roles before RLS.
- Go multi-statement business workflow atomicity is not fully audited. The event store itself preserves atomic event/idempotency/physical-batch/projection operations; service pre-reads and auxiliary operations can still occur in separate transactions.

## Release status

**NOT RELEASE CERTIFIED.** This pass closes the approval source-event/audit split and adds substantial billing and offline operator functionality. Remaining internal work includes complete Nest direct Prisma adoption, Go workflow atomicity, scheduled billing control-plane execution, callback resolver isolation, full Go/Nest parity, domain-specific offline conflict resolution, end-to-end reporting/SaaS administration verification, and database-backed integration/security/concurrency tests. RLS activation remains blocked.

### Operational reporting and inventory read-path scoping

- `InventoryService` now resolves trusted request-local shop scope and runs its shop-facing stock summary, list, batch, expiry, movement, item detail, alert, low-stock, stock update, and SKU suggestion operations through one transaction-local Prisma client.
- Inventory's projection-healing updates now complete inside the same scoped transaction instead of being launched as fire-and-forget writes after a read.
- `DashboardService` now runs summary, KPI, and alert query sets under one trusted tenant transaction; helper queries share the transaction-local client.
- `ConsumptionService` now runs summary, product, menu-item, and alert reads under trusted tenant transactions; recipe BOM and WAC helper reads inherit the transaction-local client.
- Added focused fail-closed and scoped-transaction tests for inventory, dashboard, and consumption. These tests have syntax-transpiled but Jest is not installed here.

Latest source scan after these changes:
- 34 NestJS files still contain direct Prisma model operations (excluding specs); the previous 41-file count included files now migrated in this pass.
- 197 direct model-operation textual callsites remain. This count is a candidate inventory and includes intentionally global/bootstrap/provider operations that still need explicit classification.
- Go remains at 18 direct pool callsites across five files.

### Costing query-set scoping

- `CostingService` WAC, latest production-cost, recipe-cost, and batch item-cost lookups now share a transaction-local Prisma client under trusted shop scope.
- Bulk cost resolution reuses the same scoped transaction rather than opening one transaction per SKU.
- Finished-good recipe output cost lookup in `ConsumptionService` is now constrained through the related recipe's shop, closing a cross-shop recipe-cost read path.
- Added focused costing scope tests; Jest remains unexecuted.

Updated scan after costing adoption: 33 NestJS files / 193 direct Prisma model-operation callsites remain.

### Remaining database-access inventory artifact

- Added `RESTFLOW_DIRECT_DATABASE_ACCESS_REMAINING_INVENTORY.txt` with exact current Nest direct Prisma model-operation file counts and remaining Go direct pool callsites/lines.
- Updated `RestFlow/docs/TENANT_QUERY_CLASSIFICATION.md` to supersede ninth-pass adoption counts and record current scoped-service adoption plus the RLS activation blockers.
