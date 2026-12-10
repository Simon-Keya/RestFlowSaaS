# RestFlow — Current Engineering Verification Matrix

**Current release status: NOT RELEASE CERTIFIED.** This matrix supersedes older completion labels in prior-pass notes. Code presence is not treated as proof of runtime behaviour.

| Workstream | Current status | Implemented evidence | Remaining engineering / verification |
|---|---|---|---|
| Trusted tenant primitives | Implemented; runtime unverified | Nest transaction helper + AsyncLocalStorage request scope; Go `tenantdb` transaction/executor helpers | Full semantic builds; transaction and context-leak integration tests |
| NestJS tenant adoption | Partial | Guard-populated request scope automatically used by EventStore and idempotency; explicit scopes for payment initiation/callbacks and Excel import | Migrate remaining direct Prisma repository/service operations; audit public routes and workers |
| Go tenant adoption | Broad statement-level adoption; workflow audit pending | 132 tenantdb helper usages across 24 files in business services; remaining direct pool calls classified as auth/bootstrap, provider resolver, worker control plane, event store internals | Review every multi-statement workflow for shared atomic transactions; verify all direct pool exceptions and roles |
| Worker isolation | Partial implementation | Durable job shop scope required; expiry, reports, reconciliation, variance, rebuild and worker status updates scoped | Dedicated worker control-plane role; import/notification/other job audit; database integration tests |
| Provider callback isolation | Partial implementation | System scope resolved from persisted M-Pesa/Stripe intent; signed Stripe events; M-Pesa secret, amount, phone, receipt checks | Durable provider inbox/receipt registry; least-privilege bootstrap resolver; out-of-order/retry reconciliation |
| Physical finished goods | Implemented in code; DB verification pending | Batch constraints; receipt/adjustment ledger; FEFO POS deductions; negative-stock prevention in Nest and Go EventStore | PostgreSQL migrations; concurrent receipt/adjustment/POS tests; cross-workflow reconciliation |
| Subscription billing | Partial | Explicit selected-tenant admin check; Stripe billing portal implementation | Recurring invoices, retries/dunning, payment allocation, subscription transitions, provider webhook inbox and reconciliation |
| Go/NestJS parity | Partial | Selected workflows aligned and payment/offline contracts improved | Complete route/workflow contract matrix and regression tests |
| Offline POS | Partial | Durable AsyncStorage outbox, persisted idempotency keys, same-shop replay, needs-review conflict classification, manual retry hook; bulk sync restricted to audit acknowledgements | In-app review/resolution screen, server-side conflict/reconciliation policy, crash/restart/device tests, real concurrency tests |
| Reporting and SaaS administration | Partial | Existing modules and shop-scoped reporting worker queries | Reconcile every report to ledger; verify full SaaS admin lifecycle and operational journeys |
| RLS policy coverage | Policies authored; dormant | Dynamic coverage migration for public base tables with `shop_id`/`tenant_id`; explicit batch/movement policies | Validate policy coverage on real schema; least-privilege runtime/resolver/worker roles; negative tests |
| RLS activation | Not ready; deliberately deferred | No `ENABLE ROW LEVEL SECURITY` or `FORCE ROW LEVEL SECURITY` in current migrations | Do not activate until every protected access path and bootstrap role is verified |
| Automated verification | Blocked / partial | TypeScript syntax transpilation 39/39 recent files; Go formatting clean; focused Go tests authored | Nest semantic build/Jest, Go tests/build, PostgreSQL integration, concurrency, security and migration tests |

## Twelfth-pass implementation evidence

- NestJS request-local tenant scope is populated by `ShopScopeGuard` inside request middleware and automatically consumed by EventStore and idempotency services.
- Go business-service direct pool operations were migrated to fail-closed `tenantdb.Query`, `QueryRow`, `Exec`, and `Begin` helpers. Current scan: 132 helper calls across 24 Go files.
- Go event-store append/history/idempotency/rebuild paths require trusted scope.
- Provider callbacks resolve system scope from persisted provider records; M-Pesa callback checks include amount, phone and receipt uniqueness; Stripe checks persisted intent, amount, currency and order metadata.
- Worker jobs require durable `BackgroundJob.shop_id`; selected worker reads/writes and job status updates use tenant scope.
- Finished goods have physical batches and an append-only movement ledger; POS deductions consume FEFO batches transactionally.
- Offline sync retains business conflicts for review rather than silently discarding or blindly replaying them.
- RLS policy coverage was expanded without enabling RLS.

## Known verification limitations

- TypeScript transpilation is syntax-only, not `tsc`, Nest build, or Jest.
- Go tests/build could not download dependencies because `proxy.golang.org` DNS/network access failed.
- No PostgreSQL server or `psql` client is available in the current environment; migrations and concurrency tests are unexecuted.
- No live provider credentials, public deployment, or physical device is connected.

## Thirteenth-pass status update

| Workstream | Updated status | Evidence / remaining work |
|---|---|---|
| Approval workflows | Improved; runtime unverified | Trusted-scope reads; source decision + decision event + receiving reversal share EventStore transaction; focused tests authored but Jest not run |
| Subscription billing | Expanded; not end-to-end complete | Scoped tenant operations, recurring invoice creation, invoice numbering, payment allocations, webhook inbox, Stripe retry and grace-period methods; scheduled dispatcher, least-privilege callback resolver, tax/provider verification and live lifecycle tests remain |
| Offline POS | Operator review UI added | Queue/conflict screen and explicit retry action; AsyncStorage crash safety and business-specific resolution policies remain |
| NestJS direct Prisma adoption | Partial | Current scan: 41 non-spec files / 266 textual `this.prisma` references including helper-client references; method-level migration still required |
| Go atomicity | Partial | EventStore append remains atomic; 18 direct pool calls in five files remain in bootstrap/control-plane/provider/event-store areas; workflow-level shared transaction audit remains |
| Automated verification | Syntax-only for this pass | 10 changed/new TS files transpile; semantic tsc/Jest blocked by missing deps; Go tests blocked by module downloads; no PostgreSQL/psql/Prisma CLI |
| RLS activation | Not ready; dormant | Billing webhook inbox resolver and global worker/scheduler roles not isolated; Nest/Go access adoption and DB negative tests incomplete |

Do not promote these rows to complete based on code presence alone. See the thirteenth-pass report for precise limitations.

### Thirteenth-pass operational query follow-up

Inventory, dashboard, and consumption shop-facing operations now execute under request-local tenant scope with a transaction-local Prisma client. Inventory projection healing updates are awaited inside the same transaction. Focused tests were authored. Updated source scan: 34 NestJS files / 197 direct Prisma model-operation callsites; 18 Go direct pool callsites across five files. Semantic builds and Jest remain blocked by missing dependencies.

CostingService now uses a trusted tenant transaction for WAC/production/recipe cost lookups; bulk cost lookup reuses one transaction. Consumption recipe-output costing is constrained to the current shop. Focused tests authored, Jest blocked. Updated Nest direct Prisma scan: 33 files / 193 model-operation callsites.

## Fourteenth-pass verification update — 2026-12-08

| Area | Fourteenth-pass result | Evidence / limitation |
|---|---|---|
| Traceability | Implemented in code; tests authored | `TraceService.search` and `forItem` use trusted scope and transaction-local Prisma; Jest not executable here |
| Go event-store related events | Implemented in code; DB verification pending | Parent and related events/projections share append transaction; M-Pesa success callback uses one atomic append; Go tests blocked by module download |
| Go worker control plane | Hardened; role separation incomplete | Schema verification replaces runtime DDL; tenant enqueue/status/requeue scoped; claim and durable resolver remain control-plane operations requiring least-privilege role |
| Offline queue preservation | Improved; device verification pending | Corrupt queue not silently erased; malformed entries retained for review; dead-letter copy-before-remove; AsyncStorage still lacks transactional outbox semantics |
| NestJS direct Prisma adoption | Partial | Current scan: 185 references across 32 non-test files; each needs method-level classification and migration where tenant-owned |
| Go direct pool access | Partial / control-plane-heavy | Auth, tenant resolver, provider lookup, worker control-plane, and EventStore append internals remain; bootstrap roles not yet isolated |
| Automated verification | Syntax/format only | 311 TS/TSX files syntax-transpiled; Go files gofmt-parsed; Go tests blocked by proxy DNS; no PostgreSQL or Docker |
| RLS activation | Not ready; dormant | Protected NestJS callsites and privileged bootstrap/provider/worker role separation remain incomplete; no DB negative tests |

Release status: **NOT RELEASE CERTIFIED**.


Recipe costing follow-up: `RecipeCostingService.computeBatchCost`, `getItemUnitCost`, and `getItemUnitCosts` now require trusted tenant scope and share a transaction-local Prisma client. Focused tests were authored; Jest remains unavailable. Latest Nest direct Prisma scan: 180 references across 31 non-test files.
