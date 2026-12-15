# RestFlow — Final Engineering Completion Report

**Baseline:** Eighth-pass tenant scope handoff  
**Completion pass:** Ninth (this archive)  
**Date:** 2026-12-08  

## Executive summary

This package continues from the eighth-pass foundation (transaction-local tenant settings, ShopScopeGuard scope handoff, identifier integrity for `app.shop_id` vs `app.internal_shop_id`). It implements:

1. **RLS policy migrations** for tenants, shops, memberships, membership_shops, core operational tables (`InventoryProjection`, `InventoryBatch`, `InventoryMovement`, `Event`), shop-scoped Recipe when present, catalogue overlays, and billing tables.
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
| B | RLS | COMPLETE (migrations authored) — external apply + role hardening pending |
| C | Catalogue ownership | COMPLETE (schema + SQL + RLS) |
| D | Financial/inventory integrity | PARTIAL — prior golden-path work retained; concurrent tests need live DB |
| E | Billing domain | COMPLETE (domain + service; Stripe live calls external) |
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
- RLS policies force isolation on hierarchy and operational tables.
- Billing and catalogue overlays tenant-scoped via RLS.
- Inventory Go prefers `tenant.Require` shop over client input.

## RLS implementation

Files:

- `SukariBurgersGo/db/migrations/20261208120000_tenant_rls_policies.sql`
- `RestFlow/apps/api/prisma/migrations/20261208120000_tenant_rls_policies/migration.sql`
- Catalogue + billing migrations include table-level policies.

**Do not apply FORCE RLS until** the application connects as a non-owner role and critical paths use `WithTenantTx` / `withTenantDatabaseScope`.

## Billing

Replaced stub behaviour with persisted plans, subscriptions, invoices. Portal refuses when Stripe or customer ID missing (no fake success URL).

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


## Seventeenth-pass update — 2026-12-08

See `RESTFLOW_SEVENTEENTH_PASS_IMPLEMENTATION_REPORT.md` for implementation details and verification limits. This pass added request-local trusted tenant context propagation, tenant-scoped FEFO/projection transactions, AsyncLocalStorage isolation for concurrent projection processing, tenant-scoped EventStore operations, and a scoped Nest expiry worker. Syntax transpilation passed for 664 application TypeScript files. Go tests remain blocked by unavailable module downloads; Nest build/Jest and PostgreSQL integration tests were not run.

Remaining work includes 228 direct Prisma candidate references across 37 non-test API files, provider callbacks, Go worker tenant transaction adoption, Go service atomicity, billing lifecycle, Go/Nest parity, offline POS conflicts, operational/reporting/SaaS verification, and database-backed security/concurrency tests. Control-plane access requires a separately designed privileged database role.

**Release status: NOT RELEASE CERTIFIED. RLS remains inactive.**

---

## Eighteenth-pass continuation (2026-12-10)

The eighteenth pass continues from the verified seventeenth-pass archive. It adds durable shop-column enforcement for Go jobs, database-derived per-job tenant context, transaction-aware worker query execution, tenant-local event append settings, a separate `CONTROL_DATABASE_URL` pool for Go worker queue/control-plane operations, production schema checks without DDL, and a Render background-worker service definition. See `RESTFLOW_EIGHTEENTH_PASS_IMPLEMENTATION_REPORT.md` for exact scope and validation limits.

**Status remains NOT RELEASE CERTIFIED.** Go module tests were blocked by unavailable module-proxy DNS/network; no PostgreSQL/RLS integration tests or provider tests ran. NestJS direct Prisma access, Go API service adoption, finished-goods invariants, payments/billing, parity, offline conflict resolution, reporting/admin, and platform-wide control-plane separation remain open.

## Nineteenth-pass continuation (2026-12-10)

The nineteenth pass tightens Go physical-batch consistency: strict full-quantity FEFO consumption, waste and expiry batch deductions, physical-batch-aware finished-goods adjustments and stock-count reconciliation, failure on batch-write errors, stable batch references, and a guarded event/item/batch idempotency index migration. The unsafe Go full projection-rebuild job is disabled until a projection-only rebuild is implemented. See `RESTFLOW_NINETEENTH_PASS_IMPLEMENTATION_REPORT.md`.

This is partial financial/inventory hardening, not completion of every finished-goods workflow. InventoryMovement coverage, multi-output expiry enumeration, closing-stock-count reconciliation and full DB-backed tests remain open. Release remains **NOT RELEASE CERTIFIED**.

---

## Twentieth-pass continuation (2026-12-10)

The twentieth-pass report is `RESTFLOW_TWENTIETH_PASS_IMPLEMENTATION_REPORT.md`. This pass hardens Go worker job state transitions and removes silent worker query failures; validates NestJS M-Pesa and Stripe callback amounts/identity and establishes webhook tenant scope; validates Go M-Pesa callback amount/receipt and propagates payment-state event failures; filters unrelated Stripe events; and moves Go event-store idempotency lookup inside the transaction after tenant-local settings are applied.

Validation: TypeScript syntax transpilation passed for 206 API TS files with zero syntax diagnostics; Go formatting passed. Go tests were blocked by module-proxy DNS/network failure. No live PostgreSQL tests were run. The release remains NOT RELEASE CERTIFIED and RLS remains inactive. See the twentieth-pass report for precise remaining work and control-plane limitations.

---

## Twenty-first-pass update (2026-12-10)

A twenty-first-pass remediation increment adds a separate NestJS control Prisma connection, a separately injected Go API control-plane pool, narrowly scoped SQL RPCs for provider callback and billing-admin resolution, tenant-scoped billing access plus a real Stripe Billing Portal session, a restricted Go offline event-ingest allowlist with stable idempotency, and FEFO batch transfer/non-transfer reversal primitives. It also adds a TypeScript-AST inventory of 250 Prisma operation candidates across 41 files. This does not close the full tenant access inventory or the remaining billing, offline conflict, parity, reporting, paired transfer reversal, multi-output expiry, or database test work. The snapshot remains **NOT RELEASE CERTIFIED**; PostgreSQL-backed tests and provider verification were not possible in this environment.

## Twenty-second-pass internal review — 2026-12-10

- Corrected the Render Go API web-service blueprint to declare `CONTROL_DATABASE_URL`; API and worker each now declare the secret exactly once. The value must be configured in Render and backed by a separately provisioned least-privilege role.
- Re-ran internal checks: 250 Prisma candidates across 41 API files; TypeScript syntax transpilation 206 files/zero syntax diagnostics; Go formatting clean; matching control-plane migration copies byte-identical; Render YAML parses and contains the expected secret declaration.
- Go dependency resolution/tests remain blocked by unavailable network/DNS and uncached modules. No PostgreSQL server/client was available, so database-backed tests remain unrun.
- Full detail: `RESTFLOW_TWENTY_SECOND_PASS_INTERNAL_REVIEW.md`.
- Release status remains **NOT RELEASE CERTIFIED**.

## Twenty-third-pass update (2026-12-10)

The twenty-third pass makes the control-plane provisioning path fail closed: the paired NestJS/Go SQL migrations now require the `restflow_control_plane` role and reject unsafe role attributes; NestJS and Go production startup reject exact `CONTROL_DATABASE_URL` / `DATABASE_URL` reuse; and the SQL smoke test checks that the control role has narrow RPC/catalogue access without direct tenant-table reads. Static checks are recorded in `RESTFLOW_TWENTY_THIRD_PASS_INTERNAL_REVIEW.md`. PostgreSQL execution remains blocked in this environment, and the platform remains NOT RELEASE CERTIFIED.
