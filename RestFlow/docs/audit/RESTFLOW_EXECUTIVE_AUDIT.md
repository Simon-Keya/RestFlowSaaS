# RestFlow SaaS — Executive Audit (Static Source Review)

**Review basis:** `RESTFLOW_DEPLOY_BUNDLE.zip` supplied in this conversation.  
**Review type:** source inspection plus limited local validation. No live database, deployed service, provider account, or production environment was accessed.  
**Verdict:** **NOT READY for full Go sole-backend cutover or production replacement certification.** The bundle itself contains prior Go certification documents that explicitly record unresolved replacement blockers.

## 1. Architecture observed

- Web: Next.js 15 / React 19 / TypeScript (`RestFlow/apps/web`).
- Mobile: Expo 55 / React Native 0.83 (`RestFlow/apps/mobile`).
- Control-plane and existing operational API: NestJS with Prisma/PostgreSQL (`RestFlow/apps/api`).
- Go operational API/worker: `SukariBurgersGo`, event store and projection-oriented domain packages.
- Tenant hierarchy: Phase 1A SQL migration/backfill/verification.
- Current intended migration model: staged POS-only Go strangler first; Nest remains primary for other domains until route, business logic, mobile, and realtime parity are proven.

## 2. Strengths

- Clear separation between web, mobile, Nest API, and Go operational service.
- Go code has event store/projection separation, shop-scoped advisory-lock utilities, idempotency support, decimal money package, domain packages, and a substantial test/documentation footprint.
- Existing audit material is unusually candid about non-certified areas: realtime wire compatibility, full route parity, numeric parity, concurrent oversell, and live shared-database lifecycle tests.
- Phase 1A tenant hierarchy has migration, backfill, and verification SQL rather than only a schema proposal.
- Mobile authentication uses Expo SecureStore for token storage, while other application state is persisted separately.

## 3. Findings requiring attention

| ID | Severity | Finding | Evidence / impact | Status |
|---|---|---|---|---|
| RF-SEC-001 | P0 | Go projection tenant fallback could attribute unscoped inventory/financial events to shop `1`. | `SukariBurgersGo/internal/projections/engine.go` previously resolved missing tenant to literal `"1"`; a malformed/legacy event could mutate the wrong tenant's projection. | **Fixed in this bundle**: projection now requires persisted event or payload tenant for projection-mutating event types; regression tests added. Runtime test blocked by unavailable Go 1.26 toolchain. |
| RF-SEC-002 | P1 | Nest CORS default reflected arbitrary request origins when `CORS_ORIGIN` was unset or `*`, while credentials were enabled. | `RestFlow/apps/api/src/main.ts`; production deployments missing explicit allowlist could permit credentialed cross-origin access. | **Fixed in this bundle**: production now denies CORS when unset or wildcard; development retains reflect mode. Explicit production allowlist required. |
| RF-SEC-003 | P1 | Tenant status mutation endpoint was described as a staging helper but was callable through the tenant billing controller without an environment gate. | `RestFlow/apps/api/src/modules/billing/billing.controller.ts` exposes `POST tenants/current/billing/status`; service updates `tenants.status`. | **Fixed in this bundle**: service now requires `ALLOW_TENANT_STATUS_MUTATION=true` (or config equivalent) and always denies in `NODE_ENV=production`. |
| RF-SaaS-004 | P1 | Billing remains a sandbox/stub, not a complete subscription lifecycle. | `billing.service.ts` returns empty invoices and explains that `stripe_customer_id` and Stripe Billing products are not stored/configured; portal session is a stub. | Open — requires product and Stripe account/config decisions. |
| RF-TEN-005 | P1 | Tenant context selection for billing is ambiguous for users belonging to multiple tenants. | `BillingService.requireAdmin()` selects the first active membership using `LIMIT 1` without an explicit current tenant selector/order. | Open — resolve against authenticated active-tenant context; do not pick arbitrary membership. |
| RF-OPS-006 | P1 | Go is not certified as a full Nest replacement. | `SukariBurgersGo/docs/audit/REPLACEMENT_CERTIFICATION.md`, `CERTIFICATION_PROGRESS.md`, `NEST_CLONE_STATUS.md`. Open blockers include live lifecycle test, Nest/Go numeric parity, concurrent oversell load test, mobile full contract, realtime transport parity, and full route matrix. | Open — staging evidence required. |
| RF-REAL-007 | P1 | Realtime semantics do not establish Socket.IO protocol compatibility. | Go audit docs describe native WebSocket routes while Nest clients use Socket.IO namespaces. | Open — implement compatible transport or explicitly migrate clients and test reconnect/auth/tenant scope. |
| RF-DATA-008 | P1 | Financial and inventory calculations still have float-based paths and partial parity. | `GO_ARCHITECTURE_AUDIT.md` notes float64 in POS totals/services; `BUSINESS_LOGIC_PARITY.md` notes residual WAC/COGS/date-boundary/consumption parity. | Open — prioritize golden test scenarios before broad decimal migration. |
| RF-MOB-009 | P1 | Offline queue requires a full account/shop isolation and replay audit. | `RestFlow/apps/mobile/src/lib/offline/queueManager.ts` persists a single global queue key in AsyncStorage; action shape contains no explicit account/shop ownership field. | Open — verify logout/account switching and ensure queued actions cannot replay under another identity. |
| RF-DB-010 | P1 | Tenant migration/backfill and RLS cannot be certified from source inspection alone. | Phase 1A scripts are present, but this review did not execute them against a disposable or staging database. | Open — validate on a restored staging snapshot, run verification queries, and test cross-tenant access. |
| RF-QA-011 | P2 | End-to-end and load-test evidence is insufficient for production certification. | Existing docs list multiple acceptance tests as requiring live/shared DB or mobile/realtime verification. | Open — add automated critical-path contract, race, and regression suites. |

## 4. Implementation changes made in this pass

1. `SukariBurgersGo/internal/projections/engine.go`
   - Removed the unsafe default tenant fallback for projection processing.
   - Added `projectionShopID` to prefer the persisted event tenant, support legacy payload tenant values, and reject unscoped inventory/financial projection events.
2. `SukariBurgersGo/internal/projections/tenant_scope_test.go`
   - Added regression tests for event tenant precedence, legacy payload fallback, rejection of unscoped POS sale, and no invented tenant for non-projection events.
3. `RestFlow/apps/api/src/main.ts`
   - Changed production CORS default to deny when no explicit origin allowlist is configured or wildcard is supplied. Development retains the previous convenient reflect behaviour.
4. `RestFlow/apps/api/src/modules/billing/billing.service.ts`
   - Restricted the staging tenant-status mutation helper to explicitly enabled non-production environments.
5. `RESTFLOW_COMPREHENSIVE_AUDIT_AND_REMEDIATION_PROMPT.md`
   - Added a reusable principal-engineer master prompt covering audit, evidence, implementation, verification, acceptance gates, and final handoff.

## 5. Validation performed and limitations

- ZIP integrity and repository tree inspected: PASS.
- Static source review of key architecture, audit docs, CORS, billing, offline queue, and Go projection paths: PASS.
- Go regression tests: **BLOCKED**. The repository declares Go `1.26.0`; local environment has Go `1.23.2`, and automatic toolchain download failed because network/DNS access is unavailable. Do not interpret this as a test pass.
- Nest build/typecheck/tests: **NOT RUN**. Dependencies are not installed in the extracted bundle and network access is unavailable for installation.
- Web/mobile builds: **NOT RUN** for the same dependency/toolchain limitation.
- Database migrations, tenant isolation integration tests, provider callbacks, staging cutover, and load tests: **NOT RUN**; no database/provider credentials or staging approval were supplied.

## 6. Release recommendation

- Keep Nest as the primary API for non-POS domains.
- Keep Go POS/operations cutover staged and feature-flagged; do not perform sole-backend cutover based on this static pass.
- Configure an explicit production `CORS_ORIGIN` allowlist before deployment.
- Do not enable `ALLOW_TENANT_STATUS_MUTATION` in production; leave it unset outside controlled staging tests.
- Before expanding Go traffic, complete the P0/P1 open items and run the release gates in `RESTFLOW_GO_CUTOVER_RUNBOOK.md` plus `RESTFLOW_TEST_AND_RELEASE_GATES.md`.

## 7. External checks still required

1. Restore a sanitized staging DB snapshot and run tenant migration/backfill/verification.
2. Run cross-tenant API tests for every domain and object-ID endpoint.
3. Run full POS and inventory lifecycle parity tests against Nest and Go on the same database snapshot.
4. Run concurrent last-unit sale and duplicate-idempotency tests.
5. Verify M-Pesa/Stripe signatures, replay handling, amount binding, and reconciliation using provider sandbox accounts.
6. Test mobile offline replay across logout, tenant/shop switching, app restart, and account changes.
7. Verify actual Socket.IO/native WebSocket behaviour with deployed web and mobile clients.
8. Complete staging soak, backup/restore rehearsal, and rollback rehearsal before production approval.
