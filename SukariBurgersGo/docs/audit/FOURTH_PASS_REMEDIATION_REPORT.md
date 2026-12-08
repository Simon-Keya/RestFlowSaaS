# RestFlow — Fourth-Pass Tenant Resolution Hardening

Date: 2026-12-05
Baseline: `RESTFLOW_THIRD_PASS_TENANT_HARDENING.zip`

## Scope actually completed

This pass re-opened the third-pass Go tenant resolver and its HTTP middleware. It did not certify the full RestFlow SaaS platform or complete the broader engineering handover.

### RF-TEN-020 — Tenant hierarchy metadata lookup failed open

**Severity:** P1

**Evidence:** `internal/tenant/resolver.go` previously implemented `TablesPresent` by returning `err == nil && n == 4`. Any database error, permission error, timeout, or metadata query failure therefore looked identical to an unapplied Phase 1A migration. `Resolve` could then return a legacy JWT shop context. `internal/http/middleware/tenant_middleware.go` also used the boolean result to decide whether to fall back to the legacy claim.

**Risk:** A transient database/metadata failure could silently downgrade tenant authorization to a legacy caller-supplied shop identifier.

**Implemented:**
- Replaced the ambiguous boolean-only metadata check with `HierarchyTablesPresent(ctx) (bool, error)`.
- Metadata query errors now propagate as errors; they are not treated as an absent migration.
- The middleware returns an internal authorization-unavailable response when hierarchy inspection fails.
- The non-strict staged-rollout exception is now limited to a genuine missing membership grant; database errors and inactive-tenant errors cannot trigger legacy fallback.
- Strict mode refuses to serve authenticated operational requests when the Phase 1A hierarchy is absent.
- Legacy mode remains possible only when the hierarchy is genuinely absent and strict mode is explicitly disabled for a staged non-production rollout.

### RF-TEN-021 — Partially applied tenant hierarchy migration was treated as absent

**Severity:** P1

**Evidence:** The previous check only returned true when all four expected tables existed. A partial migration (one to three tables) returned false and could therefore activate legacy fallback.

**Risk:** An incomplete migration could weaken tenant resolution instead of stopping startup/request processing.

**Implemented:**
- Added `validateHierarchyTableCount`.
- Zero required tables means hierarchy not installed.
- All four required tables means hierarchy installed.
- Any partial count returns an explicit error and fails closed.
- Added unit coverage for zero, all four, and partial counts.

## Files changed

- `SukariBurgersGo/internal/tenant/resolver.go`
- `SukariBurgersGo/internal/tenant/resolver_test.go`
- `SukariBurgersGo/internal/http/middleware/tenant_middleware.go`

## Verification

- `gofmt` completed successfully for all three changed Go files.
- The new table-count decision logic has unit tests.
- Go tests could not be executed in this environment: repository `go.mod` requires Go `1.26.0`; installed Go is `1.23.2`; automatic toolchain download failed because `proxy.golang.org` was unreachable (DNS/network unavailable).
- No PostgreSQL instance or live NestJS/Go differential harness was available, so database/RLS and behavioural parity are not verified by this pass.

## Remaining high-priority work — not represented as complete

1. Full scan and remediation of remaining fixed `shopID = "1"` defaults across Go services, workers, auth and realtime. Each call path needs business-context tracing before changing semantics.
2. PostgreSQL RLS policies and transaction-scoped tenant context; connection-pool leakage tests.
3. Explicit tenant selection for users with multiple memberships and correct organization/shop onboarding.
4. Remove the hardcoded shop assignment in Go registration/login only after the registration/onboarding contract is migrated end-to-end.
5. Full Go/NestJS endpoint and business-rule parity; current repository certification remains NOT CERTIFIED.
6. Financial float-path elimination and cent-level golden tests.
7. Stripe/M-Pesa lifecycle, webhook idempotency and reconciliation verification.
8. Realtime tenant room authorization, mobile offline E2E, worker idempotency and tenant context.
9. Operational workflows, reports, SaaS subscription lifecycle, platform administration, and frontend/mobile completeness.
10. PostgreSQL integration, concurrency, security, load, backup/restore and first-deployment verification.

## Release status

**NOT CERTIFIED — this is a narrow fail-closed tenant metadata remediation, not a full RestFlow completion or deployment approval.**
