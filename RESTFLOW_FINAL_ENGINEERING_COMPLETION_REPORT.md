# RestFlow — Final Engineering Completion Report

**Baseline:** Eighth-pass tenant scope handoff  
**Completion pass:** Tenth (this archive)  
**Date:** 2026-12-08  

## Executive summary

This package continues from the eighth-pass foundation (transaction-local tenant settings, ShopScopeGuard scope handoff, identifier integrity for `app.shop_id` vs `app.internal_shop_id`). It implements:

1. **RLS policy definitions** for tenants, shops, memberships, membership_shops, core operational tables (`InventoryProjection`, `InventoryBatch`, `InventoryMovement`, `Event`), shop-scoped Recipe when present, catalogue overlays, and billing tables. They remain dormant until application and worker transaction adoption is complete.
2. **Catalogue ownership model** — global `Item` + `tenant_items` + `shop_item_configs` with RLS.
3. **Billing domain** — `Plan`, `TenantSubscription`, `BillingInvoice` persistence; service no longer returns fake paid portal sessions.
4. **Go tenantdb Querier interface** and inventory `requireShopID` binding to trusted context.
5. **Nest `TenantDbScope` decorator** for controllers.
6. **Query classification documentation** and updated adoption inventory.
7. **CI workflow stubs** for Go and Nest/Web.
8. **Identifier-aware RLS** using legacy `app.shop_id` for operational tables and `app.internal_shop_id` / `app.tenant_id` where appropriate.

**Honest status:** Full mechanical migration of every Prisma/pgx call site to transaction helpers is **PARTIAL**. Application-level shop filters remain; RLS is the defense-in-depth layer once the app DB role is not the table owner and all paths set LOCAL config. Local `go test` could not complete in this environment due to Go toolchain/proxy constraints (module requires Go ≥1.25; proxy 502).

## Architecture overview

- **Go** — primary operational backend (`SukariBurgersGo`).
- **NestJS** — behavioural reference (`RestFlow/apps/api`).
- **Web / Mobile** — TypeScript clients; shop context headers are not authorization evidence.
- **PostgreSQL** — shared DB; RLS policies in migrations under both trees.

## Workstreams

| ID | Topic | Status |
|----|--------|--------|
| A | Tenant-scoped DB access | PARTIAL — helpers + inventory bind + classification; not all 43/36 files rewritten |
| B | RLS | PARTIAL — policies authored, activation deferred until transaction adoption |
| C | Catalogue ownership | COMPLETE (schema + SQL + RLS) |
| D | Financial/inventory integrity | PARTIAL — prior golden-path work retained; concurrent tests need live DB |
| E | Billing domain | PARTIAL — persisted domain and real portal session; invoice/subscription lifecycle sync remains |
| F | Go/Nest parity | PARTIAL — prior routes retained; full matrix not re-executed here |
| G | Frontend | PRIOR work retained (theme, org UI, switcher) |
| H | Offline POS | PRIOR foundations retained |
| I | Jobs/events | PRIOR worker structure retained; scope-per-job still required |
| J | Security | PRIOR tenant fail-closed + this RLS |
| K | Migrations | COMPLETE for new SQL; fresh DB sequence documented |
| L | CI/CD | COMPLETE (workflow files); runners external |
| M | Docker/ops | PRIOR Dockerfiles + runbook retained |

## Tenant security changes

- Correct legacy vs internal shop IDs in transaction helpers (eighth pass, preserved).
- RLS policy definitions describe hierarchy and operational isolation; they are not activated by the current migrations.
- Billing and catalogue overlays tenant-scoped via RLS.
- Inventory Go prefers `tenant.Require` shop over client input.

## RLS implementation

Files:

- `SukariBurgersGo/db/migrations/20261208120000_tenant_rls_policies.sql`
- `RestFlow/apps/api/prisma/migrations/20261208120000_tenant_rls_policies/migration.sql`
- Catalogue + billing migrations include table-level policies.

**Do not apply FORCE RLS until** the application connects as a non-owner role and critical paths use `WithTenantTx` / `withTenantDatabaseScope`.

## Billing

Persisted plans, subscriptions and invoices are present. Stripe Billing Portal now creates a real session when credentials, linked customer and trusted return URL exist. Full recurring invoice lifecycle, webhook synchronization and subscription state reconciliation remain incomplete.

## Tests executed in this environment

| Command | Result |
|---------|--------|
| Static inspection of helpers | PASS |
| `go test ./internal/tenant ./internal/tenantdb` | BLOCKED — Go toolchain/proxy (needs Go ≥1.25 or reachable module proxy) |
| Nest unit tests | BLOCKED — node_modules not installed in this environment |
| Live Postgres RLS negative tests | EXTERNAL |

## Known limitations

1. Not every service method wraps queries in tenant transactions.
2. RLS not applied to a live database in this pass.
3. Stripe/M-Pesa live verification external.
4. Full Go module download failed (proxy 502 / toolchain).

## External checks remaining

See `RESTFLOW_EXTERNAL_VERIFICATION_CHECKLIST.md`.


## Tenth-pass update — receiving and finished goods

Trusted tenant scope is now passed into GRN and finished-goods mutations. Catalogue-managed tenants are checked against tenant SKU ownership and branch availability before idempotency reservation. Rejected GRN quantities and waste-related negative finished-goods adjustments now insert their related waste events atomically with the parent event. See `RESTFLOW_TENTH_PASS_REMEDIATION_REPORT.md`. Syntax transpilation passed for the changed/new TypeScript files; dependency-backed build/Jest and PostgreSQL tests were not available. This does not close the broader tenant transaction adoption gap.

The tenth pass also scopes the expiry-sweep worker and removes premature `FORCE ROW LEVEL SECURITY` statements from current migration sources. RLS policy definitions are authored but deliberately dormant (neither ENABLE nor FORCE is issued by these migrations); full request/worker adoption and PostgreSQL negative tests are required before a separate activation migration.

Payment callbacks now verify M-Pesa amount/phone and Stripe amount/currency/order before marking a provider success as successful. Provider sandbox verification remains external.

## Tenth-pass implementation details

This pass additionally:
- scopes GRN and finished-goods catalogue authorization to the trusted membership-selected tenant/shop;
- inserts rejected-receipt and finished-goods waste events atomically with their parent event;
- scopes the expiry-sweep batch/projection work per shop;
- implements the Stripe Billing Portal session and selected-tenant membership check;
- verifies M-Pesa amount/phone and Stripe amount/currency/order metadata before marking provider success;
- keeps RLS policies authored but dormant until full request/worker transaction adoption.

See `RESTFLOW_TENTH_PASS_REMEDIATION_REPORT.md` for exact changes and limitations.

## Eleventh-pass update — physical finished-goods batch enforcement

Added a dedicated `FinishedGoodBatch` physical-lot model and migration. NestJS event writes now atomically create/increase physical lots on finished-goods receipts and lock/decrement the selected lot for adjustments, rejecting missing lots and insufficient quantities. Event idempotency is evaluated before physical mutation within the same transaction. The new table has a dormant shop-scoped RLS policy definition; RLS is not enabled.

TypeScript syntax transpilation passed for the modified event-store service. Prisma schema validation, database migration application, concurrency tests, historical lot backfill/reconciliation, and Go parity were not executable/complete in this environment. This is a partial implementation milestone, not production certification. Other remaining work listed in the prior report remains outstanding.

---

## Twelfth-pass update — 2026-12-08

The twelfth pass adds request-local NestJS tenant scope propagation using AsyncLocalStorage, automatic trusted scope adoption in EventStoreService and IdempotencyService, scoped NestJS payment initiation/callbacks and Excel imports, tenant-scoped Go event-store reads/writes, a system-shop resolver for provider callbacks and workers, and tenant-scoped Go expiry/report/reconcile/variance/rebuild operations. Go worker job updates are constrained to the active job shop. Report exports now validate date windows and report types, cap result rows, and sanitize file names.

Verification remains constrained: Go tests cannot download dependencies because the module proxy is unreachable; Nest files passed syntax transpilation but not semantic compilation/Jest; PostgreSQL integration and concurrency tests remain unexecuted. RLS remains dormant.

**Release status remains NOT RELEASE CERTIFIED.** Direct Prisma/pool access adoption, complete provider inbox/reconciliation, finished-goods movement ledger and concurrency validation, subscription invoicing, full behavioural parity, offline POS conflict handling, and operational workflow verification remain internal engineering work.

### Twelfth-pass follow-up — offline replay and RLS policy coverage

Mobile offline actions now persist stable idempotency keys and classify business/authorization conflicts as `needs_review`, retaining them for explicit retry rather than silently discarding or endlessly replaying them. The Nest bulk sync endpoint validates its batch and records deterministic acknowledgement events only. The Go bulk sync endpoint was aligned to audit acknowledgements only and cannot append arbitrary business event types. A dynamic dormant policy-coverage migration now defines policies for current tables containing `shop_id` or `tenant_id`; a SQL verification script checks the coverage. No RLS enable/force statements were added.

The offline conflict UI/device validation, full direct database access adoption, least-privilege worker control-plane role, complete payments/subscription lifecycle, backend parity, and end-to-end integration/security tests remain incomplete. Release remains NOT RELEASE CERTIFIED.

### Go transaction-adoption expansion — twelfth pass

Added fail-closed tenant-aware single-statement executor helpers and migrated direct pool operations across the Go approvals, consumption, costing, dashboard, finished-goods, inventory, kitchen, menu, POS, production, receiving, recipe, trace, variance, waste, and tenant-scoped user-administration packages. The current source scan reports 131 tenantdb helper usages across 23 Go files. Remaining direct pool access is concentrated in authentication/onboarding, tenant resolver bootstrap, provider callback bootstrap, worker control-plane operations, and the event store's manually scoped append transaction.

This does not certify workflow-level atomicity: multi-statement workflows must still be reviewed and moved into shared transactions where required. Go compilation/tests remain blocked by unavailable module downloads.

### Finished-goods ledger follow-up — twelfth pass

Finished-goods receipts and adjustments now update physical batch quantities and append `FinishedGoodMovement` ledger rows atomically with their events in both NestJS and Go. The Go DTOs now carry batch number/expiry and align adjustment quantity/idempotency with the mobile client. Database migrations define non-negative quantity/cost constraints, batch uniqueness, movement idempotency, indexes, and dormant shop policies. PostgreSQL migration execution and concurrent DB tests remain unrun; other batch mutation paths still require audit.

### Finished-goods POS deduction follow-up — twelfth pass

POS sale events now consume physical finished-good batches when stock deductions reference SKUs with finished-good lots. Both NestJS and Go lock FEFO lots, reject insufficient physical quantity, decrement batches, and append negative `SALE` movement records in the same transaction as the POS event. Items without finished-good lots remain on their existing inventory/recipe deduction path. Database-backed concurrent sale tests and full migration execution are still pending.

### EventStore/idempotency fail-closed correction — twelfth pass

NestJS EventStore and IdempotencyService now reject missing trusted scope and cross-shop mismatch. Unscoped idempotency reads and projection fallback paths were removed; duplicate-race lookup and projection refresh always execute inside trusted tenant transactions. Notification recipient membership lookup was also scoped. Focused unit specs were added, with Jest execution still blocked by absent dependencies.

### Payment authority follow-up — twelfth pass

Both backends now verify the requested payment amount against the server-calculated POS order total before provider initiation. M-Pesa is restricted to whole-KES totals, with callback amount/phone/receipt checks. Stripe minor-unit conversion now handles zero-decimal JPY separately from two-decimal currencies; Go webhook verification checks persisted amount, currency, shop and order metadata. Go provider HTTP requests are bounded and URL encoded. Sandbox lifecycle/reconciliation tests remain outstanding.

---

## Thirteenth-pass update — 2026-12-08

The thirteenth pass is documented in `RESTFLOW_THIRTEENTH_PASS_IMPLEMENTATION_REPORT.md`.

- Approval reads now require trusted tenant scope. Approval/rejection source-event mutation, decision event, and related receiving reversal are committed atomically through EventStore. Added focused approval tests.
- Billing now has durable invoice numbering, recurring invoice creation, payment allocation records, webhook inbox/deduplication, Stripe invoice retries, grace-period suspension, and Stripe subscription/invoice webhook synchronization. Tenant-facing billing operations use request-local trusted scope.
- A mobile Offline Sync operator screen now exposes queued actions and needs-review conflicts with explicit retry confirmation.
- TypeScript syntax transpilation passed for 10 changed/new files. Full semantic build/Jest remains blocked by missing dependencies and generated Prisma Client. Go tests remain blocked by unavailable module downloads. PostgreSQL and provider verification remain unavailable.

**Current release status remains NOT RELEASE CERTIFIED.** Recurring billing is not yet wired to a secure scheduled control-plane dispatcher; webhook bootstrap queries still need a least-privilege resolver; AsyncStorage is not a transactional offline outbox; domain-specific offline conflict resolution is incomplete; Nest direct Prisma adoption and Go multi-statement atomicity audits remain open. RLS remains dormant.

### Thirteenth-pass operational read-path follow-up

Inventory, dashboard, and consumption query sets now use trusted request-local tenant scope and a shared transaction-local Prisma client. Inventory projection healing is no longer fire-and-forget outside the scoped transaction. Focused unit specs were added. Current scan now finds 34 NestJS files with direct Prisma model operations (197 textual callsites) and 18 direct Go pool callsites across five files; method-level adoption is still incomplete.

### Thirteenth-pass costing follow-up

CostingService now resolves WAC, production, recipe, and item cost data inside a trusted tenant transaction; bulk cost reads share one transaction. Consumption's finished-good recipe output lookup now filters through the current shop's recipe relation. Focused costing specs were added. Updated scan: 33 NestJS files / 193 direct Prisma model-operation callsites remain.

---

## Fourteenth-pass update — 2026-12-08

See `RESTFLOW_FOURTEENTH_PASS_IMPLEMENTATION_REPORT.md` for exact file-level changes.

- Traceability search and item history now require trusted request-local tenant scope and execute event, projection, and catalogue queries through a transaction-local Prisma client. Focused tests were added.
- Go EventStore supports related events in the parent append transaction. M-Pesa successful callback receipt and order-payment events now commit or roll back together; the prior ignored second-append error is removed.
- Go worker schema startup now verifies migration-managed tables instead of performing runtime DDL. Tenant job enqueue, mark-running, and requeue operations require validated tenant scope; `RunOne` resolves active durable job scope and rejects non-runnable states.
- Offline queue corruption no longer silently appears as an empty queue; malformed records are preserved for review, and dead-letter copy occurs before active-queue removal to avoid crash-induced loss.
- Current NestJS scan: 185 direct `this.prisma.<model>.<operation>` textual references across 32 non-test files. This is a candidate count, not a proven unsafe-call count. Remaining Go pool access is concentrated in authentication/bootstrap, tenant resolution, provider lookup before scope resolution, EventStore's manually scoped append transaction, and worker control-plane operations.
- TypeScript syntax transpilation passed for 312 API/mobile TypeScript files. `gofmt -d` parsed all Go files with no formatting differences. Go tests remain blocked by module proxy DNS/network failure; no PostgreSQL, Docker, Prisma CLI, or `psql` is available.

**Release remains NOT RELEASE CERTIFIED. RLS remains dormant.** Remaining internal work includes broad NestJS direct Prisma adoption, bootstrap/provider/worker least-privilege connection separation, full workflow atomicity review, complete billing automation, backend parity, domain-specific offline conflict resolution, reporting/SaaS end-to-end verification, and database-backed security/concurrency/migration testing.


### Fourteenth-pass follow-up — recipe costing scope

RecipeCostingService now runs batch costing, single-item WAC fallback, and bulk item-cost lookups inside the request's trusted tenant transaction. Nested unit-cost lookups reuse the current async-local transaction. Added focused scope tests. The latest direct Prisma scan is 180 textual references across 31 non-test files; remaining references require method-level classification.
