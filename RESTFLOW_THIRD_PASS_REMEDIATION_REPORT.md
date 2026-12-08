# RestFlow — Third-Pass Tenant Boundary Remediation

## Scope

This pass continues from `RESTFLOW_REMAINING_GAP_CLOSURE.zip`. It focuses on a further tenant-boundary review of the Go operational API after the second-pass mobile offline changes. It does not repeat or claim completion of the earlier work.

## New confirmed findings and changes

### RF-TEN-018 — Go tenant resolver silently selected legacy shop `1` when the JWT had no shop claim
**Severity:** P1

**Evidence:** `SukariBurgersGo/internal/tenant/resolver.go` replaced an empty `claimedLegacyShopID` with `"1"` before checking membership grants.

**Risk:** A request without an explicit shop context could be resolved against a real shop identifier. Even though membership resolution still ran, the implicit selection was ambiguous and could bind a user to the wrong shop where that grant existed.

**Implemented:**
- Removed the implicit `"1"` default.
- `Resolve` now rejects an empty shop ID.
- Added defensive validation for a nil resolver/database pool.
- Added unit tests for missing user ID, missing explicit shop ID, and missing database pool.

**Files changed:**
- `SukariBurgersGo/internal/tenant/resolver.go`
- `SukariBurgersGo/internal/tenant/resolver_test.go`

### RF-TEN-019 — Production Go API could run with non-strict tenant membership enforcement by default
**Severity:** P1

**Evidence:** `cmd/api/main.go` previously enabled strict membership enforcement only when `TENANT_STRICT=true`. The default was false, including in production. In non-strict mode, the tenant middleware can fall back to the legacy JWT shop claim after membership resolution errors.

**Risk:** A production deployment missing the strict environment variable could continue using legacy shop claims even when the Phase 1A hierarchy exists, weakening the intended membership boundary.

**Implemented:**
- Production now forces strict tenant enforcement using `cfg.IsProduction()`.
- `TENANT_STRICT=true` remains available for non-production staged rollout.
- This does not remove legacy compatibility in development/staging, but production cannot accidentally opt out by omission.

**File changed:**
- `SukariBurgersGo/cmd/api/main.go`

## Validation

- `gofmt` completed successfully for changed Go files.
- Attempted `go test ./internal/tenant` with `GOTOOLCHAIN=local`.
- Test execution was blocked before compilation because the repository requires Go `1.26.0` and the available toolchain is Go `1.23.2`.
- No database-backed tenant tests or production deployment tests were possible in this environment.

## Important remaining work

A repository-wide source scan found additional `"1"` shop defaults in several Go service and worker files. They have **not** been mass-replaced: some may be legacy single-shop compatibility, read-only fallback, or background-job configuration; others may be unsafe. Each must be traced to its caller, authorization boundary, data mutation semantics, and deployment contract before changing it.

The production strict-mode change also makes a deployment prerequisite explicit: before production cutover, apply and verify the Phase 1A tenant hierarchy and ensure every authenticated operational request has a valid shop claim that is cross-checked against membership. Do not deploy this behaviour against an unprepared database.

Other high-priority work remains open:
- Explicit active-tenant selection for NestJS billing/org APIs with multiple memberships.
- Complete Go/Nest route and business-rule parity.
- PostgreSQL RLS and connection-pool tenant-context verification.
- Decimal/financial correctness and concurrency tests.
- Stripe billing lifecycle, webhook reconciliation, and customer portal.
- Socket.IO/realtime tenant room authorization.
- Full offline sync end-to-end tests.
- Production load, restore, and disaster-recovery evidence.

## Release status

This is a targeted source-level security improvement, not production certification. Keep the staged migration strategy and complete the deployment prerequisites and integration tests before promoting Go to sole operational backend.
