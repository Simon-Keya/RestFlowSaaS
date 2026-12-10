# RLS / tenant-transaction adoption inventory (historical notes retained; current source scan: twelfth pass)

## Helpers (COMPLETE)

| Stack | Path |
|-------|------|
| Go | `SukariBurgersGo/internal/tenantdb/transaction.go` |
| Go | `SukariBurgersGo/internal/tenantdb/executor.go` (Querier interface) |
| Nest | `RestFlow/apps/api/src/common/database/tenant-transaction.ts` |
| Nest | `RestFlow/apps/api/src/common/database/tenant-scope.decorator.ts` |

## RLS policy definitions (AUTHORED — activation deferred)

- `20261208120000_tenant_rls_policies`
- `20261208130000_catalogue_ownership` (includes dormant policy definitions)
- `20261208140000_billing_domain` (includes dormant policy definitions)

Current migration sources do not ENABLE or FORCE RLS. Activate only after protected request paths, worker jobs, and integration tests are complete.

## Classification

See `RestFlow/docs/TENANT_QUERY_CLASSIFICATION.md`.

## NestJS `this.prisma.` candidate files (43)

Still require per-method review. Prefer `withTenantDatabaseScope(prisma, scope, tx => ...)` for mutations and sensitive reads on shop/tenant tables.

(List unchanged from eighth pass — treat as work queue.)

## Go `pool.` candidate files (36)

Inventory now binds shop via `requireShopID`. Remaining services should pass `pgx.Tx` from `tenantdb.WithTenantTx` for writes.

## Intentionally unscoped

Auth, health, migrations, global Item taxonomy reads, billing_plans SELECT, explicit worker loops that set scope per iteration.


## Tenth-pass update

Receiving and finished-goods controllers now obtain the trusted `TenantDbScope` and perform catalogue authorization inside `withTenantDatabaseScope`. This is a narrow adoption only. `EventStoreService.appendEvent` still uses its own Prisma transaction and is not yet passed the trusted scope/transaction client; therefore these writes are not certified under FORCE RLS. Do not interpret this pass as full protected-path adoption.

## Tenth-pass worker and rollout correction

- `ExpirySweepProcessor` now uses a shop-specific worker scope for protected batch and projection queries.
- Excel import now resolves an active shop/tenant system scope and writes scoped events. The NestJS projection-rebuild processor remains intentionally disabled; the Go rebuild worker is tenant-scoped but still requires database integration tests.
- Removed premature `ENABLE` and `FORCE ROW LEVEL SECURITY` statements from current Nest/Go tenant, catalogue and billing migrations. Policies are authored but dormant. This avoids applying policies before all request and worker paths can set transaction-local scope; a separate activation migration is required later.

- `EventStoreService.appendEvent` now requires explicit or AsyncLocalStorage-propagated trusted scope for event transactions, idempotency races, and post-commit projection refresh.
- `IdempotencyService` now requires explicit or request-local trusted scope and rejects unscoped checks.
- `ProjectionEngineService` transaction client context is now `AsyncLocalStorage`-isolated; all other call sites still require review and scope propagation.

## Eleventh-pass source-tree reconciliation

A prior ninth-pass source scan found 43 NestJS TypeScript files containing direct `this.prisma.` references and 34 Go internal non-test files containing direct pool query/exec usage. The twelfth-pass source scan below supersedes those counts. The historical Go candidate count of 36 is therefore not a reliable current count; the exact per-file list should be regenerated from `TENANT_QUERY_CLASSIFICATION.md` and reviewed method by method. Direct-reference counts are candidate discovery signals, not proof that every file is tenant-owned or unsafe.

## Eleventh-pass physical finished-goods batches

- Added `FinishedGoodBatch` and migration `20261208150000_finished_goods_batches`.
- NestJS `finished_good_added` now creates/increments physical lot quantity in the same transaction as the event.
- NestJS `finished_good_adjusted` locks the selected shop/item/batch row and rejects decrements greater than available quantity.
- Event idempotency is checked before the batch mutation in the same transaction.
- NestJS and Go now write batch receipt/adjustment movements and FEFO POS sale deductions. Database integration/concurrency verification and historic lot backfill/reconciliation remain pending.


## Twelfth-pass source reconciliation — current counts supersede historical 43/36 figures

A fresh scan of the current working source tree reports:

- **NestJS:** 42 files contain direct `this.prisma.` references. This is a candidate count, not an unsafe-file count; each query must be classified as tenant-owned, global/auth/bootstrap, worker, or already transaction-scoped. There are 52 EventStore append callsites and 8 explicit `tenant_scope` callsites. Request-local `TenantScopeContext` now supplies trusted scope automatically to guarded HTTP calls; explicit `tenant_scope` appears at system/background boundaries such as payment callbacks and Excel import.
- **Go:** 132 `tenantdb.Query`, `QueryRow`, `Exec`, or `Begin` helper calls across 24 files. Direct pool calls remain concentrated in authentication/onboarding, tenant/system-shop resolver bootstrap, provider callback bootstrap and cross-tenant receipt uniqueness, worker queue control-plane operations, and EventStore's own scoped append transaction. The count of direct calls includes helper internals and is not a count of unsafe methods.
- Business-service packages migrated to Go tenantdb helpers include approvals, consumption, costing, dashboard, finished goods, inventory, kitchen, menu, POS, production, receiving, recipes, traceability, variance, waste, and tenant-scoped user administration.
- Go EventStore append/history/idempotency/rebuild operations now require trusted tenant scope. Selected worker operations and provider callback event writes also use system scope.

## Twelfth-pass policy coverage and finished-goods ledger

- `20261208160000_tenant_rls_policy_coverage` adds dormant shop/tenant policies for current public base tables with `shop_id` or `tenant_id` columns. It does not enable RLS.
- `20261208170000_finished_goods_movement_ledger` adds the append-only movement ledger. Go migration also creates `FinishedGoodBatch` if it does not exist.
- NestJS and Go EventStore paths now record receipts, adjustments, waste, and FEFO POS sales against physical finished-good batches in the same transaction as the corresponding event.
- Database-backed verification is still outstanding; do not certify physical stock enforcement until migration and concurrency tests pass.

## Current activation gate

RLS remains dormant. Before a separate activation migration can be authored/applied, complete remaining direct Prisma access adoption, audit every Go multi-statement workflow for shared transaction boundaries, isolate auth/provider/worker bootstrap under least-privilege roles, and pass negative cross-tenant tests as a non-owner runtime role.

## Thirteenth-pass reconciliation

- `ApprovalsService` now reads under `withTenantDatabaseScope`; approval/rejection source-event mutation and associated decision/reversal events are committed through EventStore in one transaction.
- Billing request operations now use request-local trusted scope and scoped Prisma transactions. Billing webhook initial inbox/record/shop resolution is still a privileged bootstrap exception and is not ready for RLS activation.
- New billing allocation and webhook inbox tables have tenant policy definitions in `20261208161000_billing_lifecycle`; the policies are dormant and fail closed for null tenant context.
- New mobile Offline Sync review screen does not change the underlying AsyncStorage durability model.
- Latest direct-reference scan: 41 NestJS non-spec files / 266 textual `this.prisma` references (including scoped helper references); Go 18 direct pool callsites across five internal files. These are discovery metrics, not an unsafe-call count.

### Thirteenth-pass additional service adoption

- InventoryService shop-facing methods now use a trusted-scope transaction-local Prisma client; inventory projection healing is awaited within the scoped transaction.
- DashboardService summary/KPI/alert query sets now share a tenant-scoped transaction-local Prisma client.
- ConsumptionService summary/product/menu/alert reads and their recipe/WAC helper queries now inherit a tenant-scoped transaction-local Prisma client.
- ApprovalsService was migrated in the preceding section of this pass.
- Updated scan: 34 files contain direct Prisma model operations (197 callsites); Go still has 18 direct pool callsites across five files. These remain the next review inventory, not a statement that every direct call is unsafe.

- CostingService WAC/production/recipe cost query paths now share a trusted transaction-local Prisma client; bulk SKU cost reads reuse one transaction.
- Consumption finished-good recipe-output costs are filtered through the current shop's recipe relation.
- Latest scan: 33 NestJS files / 193 direct Prisma model-operation callsites; 18 Go direct pool callsites across five files.


## Fourteenth-pass additions — 2026-12-08

- `TraceService.search` and `TraceService.forItem` now use request-local trusted scope and transaction-local Prisma access. Added focused tests.
- Go M-Pesa callback parent/related event persistence is now one EventStore transaction through `AppendInput.RelatedEvents`; related shop IDs are validated against the parent trusted scope.
- Go worker enqueue, mark-running, and requeue transitions are tenant-scoped. Worker schema verification no longer performs runtime DDL. Claim/Get/system-failure fallback remain control-plane operations and require a dedicated least-privilege role before RLS activation.
- NestJS direct Prisma textual scan now reports 185 references across 32 non-test files. These remain candidates requiring method-level classification; this count is not a count of confirmed vulnerabilities.
- RLS remains dormant.

### Fourteenth-pass recipe-costing follow-up

- `RecipeCostingService.computeBatchCost`, `getItemUnitCost`, and `getItemUnitCosts` now require request-local trusted scope and use one AsyncLocalStorage transaction client for nested lookups.
- Latest textual NestJS direct Prisma scan: 180 references across 31 non-test files. See `RESTFLOW_DIRECT_DATABASE_ACCESS_REMAINING_INVENTORY.txt` for exact paths/lines.
