# RestFlow Sixth-Pass Remediation Report

**Baseline:** `RESTFLOW_FIFTH_PASS_TENANT_AND_DATA_INTEGRITY.zip`  
**Pass:** Sixth engineering continuation  
**Release status:** NOT CERTIFIED  
**Deployment posture:** First deployment; no live environment assumed.

## 1. Findings addressed

### P1 — Resolver legacy fallback contradicted the fail-closed deployment posture

The HTTP tenant middleware rejected requests when the tenant hierarchy migration was absent, but `tenant.Resolver.Resolve` still contained a legacy fallback that returned a synthetic active context when the four hierarchy tables were missing. WebSocket/Socket.IO paths call the resolver directly, so this could bypass the HTTP middleware's migration gate.

**Implemented:** Removed the legacy fallback. The resolver now returns `ErrTenantHierarchyRequired` if the hierarchy is absent and never issues an operational tenant context from a legacy JWT shop alone. Membership resolution also requires `shops.tenant_id = memberships.tenant_id`.

### P1 — Database did not enforce that membership grants stay within the membership's tenant

`membership_shops` linked a membership and a shop independently. The application generally checked tenant ownership, but the database did not prevent a cross-tenant grant created by a future code path, manual SQL, or race.

**Implemented:** Added an additive migration that first detects and refuses to proceed if existing cross-tenant grants are present, then installs database triggers enforcing tenant equality on membership-shop inserts/updates and preventing tenant changes that would invalidate existing grants. The same SQL is included for Prisma and Go migration paths.

### P2 — Tenant context validation accepted incomplete context objects

The Go `tenant.Require` helper previously checked only membership activity and allowed an empty tenant status. This was weaker than the resolver's intended validated context contract.

**Implemented:** `Require` now requires user, tenant, internal shop, legacy shop, membership, role, active membership, and exactly `ACTIVE` tenant status.

## 2. Tests added

- Complete active tenant context accepted.
- Missing tenant context rejected.
- Incomplete tenant context rejected.
- Suspended tenant context rejected.
- Resolver hierarchy-required sentinel covered.

## 3. Migration

New migration:

`20261208100000_membership_shop_tenant_integrity`

Apply after Phase 1A tenant hierarchy migration and before enabling any future RLS policies. Apply through only one migration authority in a given database; do not run both Prisma and Go copies against the same database independently.

The migration intentionally fails if cross-tenant membership grants already exist. Review and repair such rows explicitly; do not automatically reassign them.

## 4. Validation status

- `gofmt`: run on changed Go files.
- Go tests: not executed because the available Go toolchain is 1.23.2 and the module requires Go 1.26.0.
- PostgreSQL migration: not executed; no disposable PostgreSQL instance is available.
- Prisma validation/build: not executed; project dependencies are not installed.
- ZIP integrity: verified after packaging.

## 5. Remaining P1/P2 blockers

1. PostgreSQL RLS remains unimplemented. Do not enable policies until request-scoped transaction context is propagated through every Prisma and pgx data path, including workers.
2. Global `Item` remains a shared catalogue model; tenant/shop-owned catalogue mapping is still required.
3. Full Go/NestJS endpoint, response, side-effect, and business-rule parity remains uncertified.
4. SaaS billing and platform subscription lifecycle remain incomplete.
5. Financial concurrency and accounting invariants require PostgreSQL integration tests.
6. POS, purchasing, production, waste, reconciliation, and reports need full end-to-end verification.
7. First-deployment observability, backups, restore drills, CI/CD, and secrets configuration remain to be completed.

## 6. Release decision

**NOT CERTIFIED.** This pass closes a direct legacy resolver fallback and adds database-level tenant consistency for membership-to-shop grants. It does not complete RLS, catalogue isolation, billing, parity, or full operational verification.
