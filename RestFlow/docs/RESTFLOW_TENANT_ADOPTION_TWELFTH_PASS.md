# Tenant Adoption Inventory — Twelfth Pass

## Request and event infrastructure

| Surface | Twelfth-pass status | Remaining concern |
|---|---|---|
| NestJS authenticated HTTP scope | AsyncLocalStorage context populated by ShopScopeGuard | Verify middleware ordering in full Nest runtime and all alternate transports |
| NestJS EventStore writes | Explicit scope or request-local scope; shop mismatch rejected | Public/internal call sites and all transaction callers require audit |
| NestJS idempotency | Explicit or request-local scope | Other direct Prisma operations remain |
| NestJS payment initiation | Explicit tenant scope | Full payment lifecycle and provider reconciliation incomplete |
| NestJS payment callbacks | System scope resolved from stored payment's shop | Bootstrap lookup and cross-tenant receipt uniqueness need least-privilege design |
| NestJS Excel import | Active shop/tenant resolved; events explicitly scoped | Validate queue provenance, file storage lifecycle, retry and cancellation |
| Go event append | Trusted context required; local settings applied | Service repositories still have direct pool access |
| Go event history/idempotency/rebuild queries | Tenant transactions | Broader repository/query adoption remains |
| Go worker scope | Durable shop column required; active shop/tenant resolution | Worker bootstrap DB role and full job lifecycle still need deployment verification |
| Go worker reads/writes | Expiry, reports, reconcile, variance, rebuild scoped | Worker store claim/enqueue and other global maintenance paths need least-privilege separation |

## Candidate file inventory

The historical 43 NestJS / 36 Go counts are not treated as a completion metric. They require reconciliation against each current database access callsite. A current source scan found 52 NestJS `appendEvent` callsites and 20 remaining direct Go pool calls in `internal`; those counts include tests, control-plane access, resolver/bootstrap operations, and protected business operations, so they are not equivalent to unsafe-file counts. Classify each callsite by data ownership, authorization boundary, transaction scope, and worker/provider role before marking it complete.

## RLS status

Policies remain dormant. Do not activate them until all direct protected Prisma/pgx access paths are transaction-scoped, callback/worker bootstrap access is least-privilege, and negative tests pass as a non-owner runtime role.


## Dormant policy coverage expansion

Migration `20261208160000_tenant_rls_policy_coverage` defines policies for every current public base table with a `shop_id` or `tenant_id` column. Shop policies use `app.shop_id` for text-like legacy identifiers and `app.internal_shop_id` for UUID identifiers; tenant-only tables use `app.tenant_id`. The companion SQL test verifies policy definitions. These are policy definitions only: RLS is not enabled. `BackgroundJob` requires a dedicated control-plane worker role for claim/enqueue before activation.

## Go service statement adoption expansion

The Go `tenantdb` package now exposes fail-closed `Query`, `QueryRow`, `Exec`, and `Begin` helpers. Protected business-service packages have been migrated to those helpers. The current source scan reports 132 helper usages across 24 files. Remaining direct pool access is limited to authentication/onboarding, trusted tenant/system-shop bootstrap resolution, provider callback bootstrap/receipt uniqueness, worker queue control-plane operations, and the event store's own transaction implementation.

Per-statement scope is not equivalent to workflow atomicity. Any workflow with multiple dependent reads/writes must use one `tenantdb.Begin` or `tenantdb.WithTenantTx` boundary and have integration tests proving rollback and concurrency behaviour.

## NestJS EventStore/idempotency hardening

All NestJS EventStore writes now require explicit or request-local trusted scope; missing scope is rejected before database access. The old unscoped fast idempotency lookup and unscoped projection fallback have been removed. Idempotency checks also fail closed without scope. Notification recipient membership validation uses the trusted tenant transaction. Unit specs cover missing scope and cross-shop mismatch.
