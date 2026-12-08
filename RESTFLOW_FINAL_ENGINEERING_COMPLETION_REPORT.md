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
