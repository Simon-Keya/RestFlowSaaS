# RLS / tenant-transaction adoption inventory (updated ninth pass)

## Helpers (COMPLETE)

| Stack | Path |
|-------|------|
| Go | `SukariBurgersGo/internal/tenantdb/transaction.go` |
| Go | `SukariBurgersGo/internal/tenantdb/executor.go` (Querier interface) |
| Nest | `RestFlow/apps/api/src/common/database/tenant-transaction.ts` |
| Nest | `RestFlow/apps/api/src/common/database/tenant-scope.decorator.ts` |

## RLS migrations (COMPLETE — apply externally)

- `20261208120000_tenant_rls_policies`
- `20261208130000_catalogue_ownership` (includes RLS)
- `20261208140000_billing_domain` (includes RLS)

## Classification

See `RestFlow/docs/TENANT_QUERY_CLASSIFICATION.md`.

## NestJS `this.prisma.` candidate files (43)

Still require per-method review. Prefer `withTenantDatabaseScope(prisma, scope, tx => ...)` for mutations and sensitive reads on shop/tenant tables.

(List unchanged from eighth pass — treat as work queue.)

## Go `pool.` candidate files (36)

Inventory now binds shop via `requireShopID`. Remaining services should pass `pgx.Tx` from `tenantdb.WithTenantTx` for writes.

## Intentionally unscoped

Auth, health, migrations, global Item taxonomy reads, billing_plans SELECT, explicit worker loops that set scope per iteration.


## Seventeenth-pass update — 2026-12-08

### Implemented in this pass

- Nest request-local `TenantScopeContext` and global `TenantScopeInterceptor` now propagate only the trusted scope attached by `ShopScopeGuard`.
- FEFO methods require matching trusted scope and use transaction-local Prisma clients; nested FEFO operations reuse the active transaction.
- ProjectionEngine uses AsyncLocalStorage for its active transaction client, avoiding cross-request mutable-client races. Projection writes and FEFO batch mutations now share a tenant-scoped transaction.
- EventStore append/read paths require trusted shop scope and establish PostgreSQL transaction-local tenant settings for protected event operations.
- Nest expiry worker receives internal shop + tenant IDs, verifies the binding in the scoped transaction, and uses only the transaction client for tenant-owned batch/projection data.
- Full projection rebuild remains disabled pending separation of read-model replay from physical stock mutations.

### Current direct Prisma candidate scan

A textual scan finds **228** direct `this.prisma` model-operation references across **37** non-test API files. This scan is only a candidate inventory: it does not classify each call as unsafe, and it may miss aliases or repository abstractions. Review method-by-method.

### Still not ready for RLS

- Go worker store and handlers remain to be migrated to per-job trusted tenant transactions.
- Nest provider callbacks and public webhook routes need explicit tenant resolution before tenant-owned reads/writes.
- Scheduler, auth, membership resolution, migrations, and other control-plane access need a separately designed privileged DB role.
- Remaining Nest direct Prisma paths and Go pgx pool paths need method-level review.
- No database-backed negative isolation or concurrency tests have run in this environment.

**RLS stays inactive. Do not apply FORCE RLS migrations until every application, callback, worker, and control-plane access path is proven ready.**

## Eighteenth-pass worker update (2026-12-10)

Go background worker handlers now require an active tenant transaction, resolve trusted tenant/shop identifiers from the durable job shop column via the control-plane pool, and route operational SQL through the active pgx transaction. The Go worker has a distinct production `CONTROL_DATABASE_URL` pool for job queue/status and tenant hierarchy lookup; `DATABASE_URL` remains the tenant data pool. This is limited to the Go worker. It does not complete the remaining Go API or NestJS call-site adoption, nor does it authorize RLS activation. See `RESTFLOW_EIGHTEENTH_PASS_IMPLEMENTATION_REPORT.md`.

## Nineteenth-pass physical batch update (2026-12-10)

Go FEFO consumption now fails when physical batches cannot satisfy the full requested outflow; waste and expiry deduct physical lots; finished-goods negative adjustments consume lots and positive adjustments create lots; stock-increase projection no longer suppresses batch-write errors. A guarded event/item/batch unique-index migration protects batch replay. This remains partial: complete InventoryMovement coverage, all multi-output/stock-count/reversal/transfer paths, and DB-backed validation remain outstanding. See `RESTFLOW_NINETEENTH_PASS_IMPLEMENTATION_REPORT.md`.

Additional nineteenth-pass safeguards: physical lot reconciliation is now applied during closing stock counts; expired batches are decremented by exact lot; Go full projection rebuild is disabled because ordinary event replay can mutate physical inventory twice. InventoryMovement coverage and all reverse/transfer/provider workflows remain to be completed.
