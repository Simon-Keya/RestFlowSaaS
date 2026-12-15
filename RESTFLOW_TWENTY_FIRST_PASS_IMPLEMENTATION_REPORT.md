# RestFlow — Twenty-first-pass implementation report

Date: 2026-12-10

## Scope and source

This pass starts from the twentieth-pass archive and applies the source changes listed below. It is a remediation increment, not a release certification. The expanded TypeScript-AST Prisma scan now inventories model operations, tagged-template raw queries, and transaction calls; this is broader than the earlier 225-candidate scan.

## Implemented in this pass

### 1. Control-plane separation for provider callbacks and billing authorization

- Added NestJS `ControlPrismaService`, backed by `CONTROL_DATABASE_URL`. Production startup fails if it is absent; development may fall back to the ordinary database URL.
- Go API now opens a distinct control-plane pool and injects it into payment callbacks. The Go worker already used a separate control pool; the shared config now exposes `ControlDatabaseURL` rather than having the repository read that setting ad hoc.
- Added migration `20261210120000_payment_control_plane_rpcs` and a matching Go SQL migration copy. It provides three narrow database functions: active callback tenant resolution, exact M-Pesa STK initiation lookup, and tenant billing-admin membership resolution. The control role receives function execution grants when provisioned before migration, plus read-only access to the global billing-plan catalogue; it does not need broad SELECT grants on the operational event table or tenant hierarchy tables for these flows.
- NestJS and Go M-Pesa callback resolution now use those functions through the control-plane connection, then append tenant events using the tenant-scoped application transaction.

### 2. Billing portal and tenant authorization

- Fixed the BillingController/BillingService method-signature mismatch by making tenant ID explicit in both service operations.
- Billing admin authorization now verifies the user against the exact authenticated tenant, instead of selecting the user's first active membership.
- Subscription reads/creation and entitlement reads require a matching trusted `TenantScopeContext` and use `withTenantDatabaseScope`.
- The Stripe billing portal endpoint now creates a real Stripe Billing Portal session when configured, and only accepts a same-origin return URL.
- This does **not** complete recurring invoice generation, subscription lifecycle webhooks, payment allocation, refunds/reversals, dunning, or provider reconciliation.

### 3. Offline sync hardening

- Go bulk sync is now acknowledgement/audit-only (`client_sync_ack`); it rejects all domain mutations, provider callbacks, approvals, role changes, and unknown event types. Offline domain actions must replay through their authenticated, validated domain endpoints.
- Stable client IDs are mandatory; a deterministic event/client key is derived when an explicit idempotency key is absent.
- Removed the unsafe idempotency preflight read; the event store's transactional append is the idempotency authority.
- Sync acknowledgement append failures are no longer silently discarded.
- Added unit coverage for the offline event allowlist.
- The mobile queue remains an AsyncStorage-backed, user/shop-partitioned retry/dead-letter queue. A full device-authenticated conflict-resolution UI and a durable IndexedDB web outbox are not implemented in this pass.

### 4. Physical stock ledger

- Added FEFO service operations to transfer a physical batch between two active shops assigned to the same membership and tenant. Source/destination stock projections and signed `TRANSFER_OUT`/`TRANSFER_IN` movements run in one tenant transaction; the destination shop's transaction-local RLS scope is switched only after its membership/tenant relationship is verified.
- Added append-only movement reversal for non-transfer movements. It writes a compensating `REVERSAL` row and updates batch/projection quantities only when the physical batch and stock projection can safely absorb the reversal.
- Individual reversal of either half of a transfer is explicitly rejected to avoid one-sided stock creation. A paired transfer-reversal workflow and API/controller integration remain outstanding.
- Multi-output production already iterates the `outputs` array and creates output batches, but multi-output expiry/disposal semantics and a complete ledger audit across every movement-producing workflow remain outstanding.

### 5. NestJS Prisma access inventory

- Added `RestFlow/apps/api/scripts/audit-prisma-scope.cjs` and generated `RestFlow/apps/api/docs/PRISMA_TENANT_ACCESS_CANDIDATES.md` plus JSON inventory.
- Expanded AST scan: **250 Prisma call candidates across 41 API source files**, including direct model calls, `$queryRaw`/`$executeRaw` tagged templates, and `$transaction` calls. A candidate is not automatically a vulnerability; each must be classified by trust boundary and data ownership.
- The inventory includes enclosing method, source line, connection, model/client, and operation. It does not mean all 250 were migrated. The remaining tenant-owned methods still require individual review and conversion to trusted tenant transactions where applicable.

## Validation performed

- TypeScript `transpileModule` syntax pass: 210 API TypeScript files (source plus Prisma service files), zero syntax diagnostics. This is syntax-only; no dependency-backed TypeScript semantic check or Nest build was possible because the archive has no installed `node_modules`.
- `gofmt -d` on modified Go files: no formatting differences.
- `go test ./internal/sync ./internal/payments ./cmd/api` was attempted with module downloads disabled and could not start because required modules (pgx, uuid, JWT, decimal, Sentry, Prometheus, etc.) are not cached. This is an environment/dependency block, not a passing test result.
- No PostgreSQL server/client is available in this environment. The new SQL migration, RLS policies, concurrency behaviour, callback RPC grants, transfer/reversal atomicity, and tenant isolation were not executed against a database.
- No Stripe or M-Pesa credentials were available; no live provider requests or webhooks were exercised.

## Remaining work — not closed

| Workstream | Current status |
|---|---|
| NestJS tenant access | **Open.** Expanded scan lists 250 calls across 41 files. Only the callback and billing control-plane paths were moved in this pass; method-level classification/migration of remaining tenant-owned access is incomplete. |
| Go transaction adoption | **Open.** Worker/event-store/callback paths are improved, but the remaining API service methods still need a complete multi-statement atomicity and trusted-transaction review. |
| Payment lifecycle | **Open.** Stripe portal is implemented; recurring invoicing, subscriptions/webhooks, allocation, settlement, refunds, reversals, dunning and reconciliation remain. |
| Physical inventory | **Partially implemented.** FEFO receive/consumption plus transfer and non-transfer reversal primitives exist. Paired transfer reversal, endpoint integration, exhaustive movement coverage, and multi-output expiry remain. |
| Go/NestJS parity | **Open.** No complete route/DTO/business-rule matrix or contract suite was produced. |
| Offline POS | **Partially implemented.** Existing mobile durable local queue and idempotent direct-endpoint replay are retained; Go bulk ingest is restricted. Device-bound auth, conflict resolution UX, and cross-platform outbox guarantees remain. |
| Reporting/SaaS administration | **Open.** Worker report hardening and billing portal are not equivalent to complete operational reporting or platform administration. |
| PostgreSQL tests | **Blocked / not run.** Requires a real PostgreSQL instance, migrated schema, and least-privilege roles. |
| Control plane | **Partially implemented.** Separate connections and narrow RPCs now cover callback lookup and billing admin. Shop-scope guard, auth, other provider, hierarchy, job and SaaS-admin control-plane paths remain. |

## Release decision

**NOT RELEASE CERTIFIED.** Do not enable `FORCE ROW LEVEL SECURITY` on any additional table, do not represent this snapshot as production-ready, and do not deploy it as certified until the remaining access paths are migrated, the paired inventory workflows and lifecycle gaps are closed, and database-backed security/concurrency/integration tests pass under the actual least-privilege application and control-plane roles.
