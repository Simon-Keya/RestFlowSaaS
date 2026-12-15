# RestFlow — Eighth Pass: Tenant Scope Handoff and Identifier Integrity

## Implemented

### 1. Corrected shop identifier ambiguity in RLS context

The existing tenant context carries two different shop identifiers: the legacy operational `shop_id` string used by existing inventory/event/projection tables, and the internal UUID primary key in `shops.id`. The seventh-pass transaction helpers incorrectly exposed the internal UUID as `app.shop_id`. This pass corrects that before any RLS policy is authored:

- `app.shop_id` now receives the legacy operational identifier (`LegacyShopID` in Go).
- `app.internal_shop_id` now receives the relational `shops.id` UUID.
- Both Go and NestJS transaction helpers set both values transaction-locally.
- The RLS readiness diagnostic reports both settings.

This distinction is essential: a policy comparing a legacy `shop_id` column to the internal UUID would deny valid rows or, if weakened to compensate, risk incorrect isolation.

### 2. Completed NestJS authorization-to-database-scope handoff

`ShopScopeGuard` now attaches `tenantDatabaseScope` after it has verified the active membership, active tenant, and explicit branch grant. The scope contains user ID, tenant ID, legacy shop ID, internal shop UUID, membership ID, and the membership role. The guard reuses the validated `shops.id` returned by the membership query; it does not accept an internal shop ID from client input. The shared `TenantDatabaseScope` type is used by the Prisma transaction helper.

### 3. Added tests and adoption inventory

- Expanded Go scope tests to assert that legacy and internal shop identifiers remain distinct.
- Expanded `ShopScopeGuard` tests to assert the exact server-derived scope.
- Added Prisma helper tests for incomplete-scope rejection and for setting scope before protected callback work.
- Added `RESTFLOW_RLS_TRANSACTION_ADOPTION_INVENTORY.md`, a source-level list of files containing Prisma/pgx pool calls that need review. It currently identifies 43 NestJS files with `this.prisma.` references and 36 Go files with `pool.` references. These are review candidates, not a count of tenant-owned queries; some are bootstrap, public, or worker operations.

## Validation

- `gofmt -d` on changed Go files produced no output.
- Static scan confirms both helpers set `app.shop_id` and `app.internal_shop_id`.
- Static migration scan found no `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY`, or `CREATE POLICY` statements; no RLS activation was attempted.
- Go tests, Jest, TypeScript build, Prisma validation, and PostgreSQL integration tests were not run in this environment. The repository requires Go 1.26.0, while the available toolchain is 1.23.2; Node dependencies and a PostgreSQL instance are not installed in the extracted workspace.

## Remaining work

1. Review each candidate in the adoption inventory and classify queries as tenant-scoped, platform-admin, authentication/bootstrap, public, or system-worker.
2. Introduce a tenant-aware repository/executor abstraction and migrate protected Go queries.
3. Propagate `tenantDatabaseScope` into service entry points and migrate protected Prisma queries to the transaction client.
4. Separate worker/system roles and explicitly scope background jobs.
5. Design per-table policies only after the schema inventory is authoritative.
6. Add PostgreSQL integration tests for cross-tenant reads/writes, missing context, rollback, connection reuse, and concurrent tenant requests.
7. Enable and force RLS incrementally with a rollback plan.

## Release assessment

This pass fixes a foundational identity mismatch and completes the NestJS request-scope handoff. It does not enable RLS, migrate all service queries, or certify database-level tenant isolation. Existing application-level authorization remains the active isolation control.
