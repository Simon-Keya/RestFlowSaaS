# RestFlow — Twentieth-Pass Implementation Report

Date: 2026-12-10

## Scope

This pass addresses concrete worker atomicity and provider-callback defects found during review of the nineteenth-pass source archive. It does not certify the full remaining programme.

## Implemented

### Go background jobs and transaction behaviour

- `BackgroundJob` state changes now use compare-and-set predicates. A job can only transition from queued/failed to running, running to succeeded/failed, and failed/running to queued. Updates verify exactly one affected row, preventing stale workers from silently overwriting a newer job state.
- Progress updates are accepted only while a job is running.
- Reconcile/backfill handler now validates its mode and date, fails on query/scan/insert/progress errors rather than silently recording a successful job, and uses the tenant transaction executor for every tenant-owned query.
- Variance/consumption handler validates scope and date ranges; scan, iteration, update and progress errors now fail the enclosing job transaction instead of being skipped.
- Report handler validates report type/date range, sanitizes shop/job-derived filename components, and propagates scan, row-iteration, CSV-write and progress errors.
- Existing `tenantdb.ExecutorFor` and `HasTenantTx` checks remain required by worker handlers. Tenant-owned worker queries are routed through the transaction from context.

### Payment callbacks

- NestJS M-Pesa successful callbacks now require a paid amount and receipt, compare the paid amount against the persisted initiation amount, and reject mismatches rather than merely logging them.
- NestJS Stripe webhooks now verify stored intent amount, currency, order ID and shop metadata before accepting payment state changes.
- NestJS payment callbacks resolve shop and active membership from the stored tenant hierarchy, establish a system webhook tenant scope, and execute idempotency/event writes inside that scope.
- Go M-Pesa callback processing now validates successful callback amount/receipt against the persisted initiation and active tenant hierarchy; it no longer ignores failure to append the order-payment update event.
- Go Stripe webhook handler ignores unrelated Stripe event types instead of treating them as payment-intent creation events.
- Go event append idempotency preflight was moved inside the transaction after transaction-local tenant settings are installed. The old pool-level preflight was not safe under RLS because it ran before `SET LOCAL` context existed.

## Validation

- TypeScript syntax transpilation: 206 API TypeScript files checked; zero syntax diagnostics. This is syntax-only, not a semantic type check or Nest build.
- `gofmt` applied to changed Go files; no formatting diff remained.
- `go test ./internal/worker ./internal/tenantdb ./internal/fefo` was attempted and blocked because the environment cannot resolve/reach `proxy.golang.org` to download required modules.
- No PostgreSQL instance was available. No live callback, worker concurrency, transaction rollback, RLS, tenant isolation or migration tests were run.

## Open risks / remaining work

1. NestJS still has a large direct Prisma access surface. Latest source scan found 225 direct model-operation candidates across 36 files; these are candidates requiring method-by-method classification, not 225 confirmed vulnerabilities. Most services still need tenant transaction adoption or explicit classification as control-plane/public operations.
2. NestJS callback hierarchy resolution currently uses the existing Prisma service. A dedicated restricted control-plane Prisma connection/role is still required before RLS is activated; this pass does not pretend the lookup can run after forced RLS without that separation.
3. Go callback tenant hierarchy lookup currently uses the payment service pool. Production must route this lookup through a restricted control-plane pool; the payment service does not yet receive a separate control pool.
4. Go API service transaction adoption and atomicity review remains incomplete outside the worker/event-store paths touched here.
5. Payment lifecycle still needs persisted settlement/refund/reversal/dispute/reconciliation handling, provider webhook event deduplication and provider-side verification in a real environment.
6. Physical `InventoryMovement` ledger coverage, reversals, transfers, and complete multi-output expiry semantics remain open. Existing twentieth-pass work does not close those requirements.
7. Go/NestJS parity matrix and contract tests remain incomplete.
8. Offline POS durable outbox, idempotent replay, device authorization and conflict-resolution UX remain incomplete.
9. Reporting and SaaS administration remain incomplete beyond the worker report hardening above.
10. Database-backed integration, security, concurrency and negative tenant-isolation tests remain outstanding.
11. Control-plane access still needs explicit restricted roles/connections across NestJS and Go. RLS remains inactive.

## Release decision

**NOT RELEASE CERTIFIED.** Do not enable FORCE RLS or deploy this snapshot as production-certified until the open access paths, control-plane roles and database-backed tests are completed.
