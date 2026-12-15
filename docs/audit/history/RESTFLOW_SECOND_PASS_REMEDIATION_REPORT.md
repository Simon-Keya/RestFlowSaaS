# RestFlow — Second-Pass Remaining-Gap Closure Report

**Review type:** Continuation audit and implementation pass  
**Source:** Previously audited `RESTFLOW_DEPLOY_BUNDLE_AUDITED.zip`  
**Scope:** Targeted inspection of prior open findings, mobile offline queue lifecycle, auth context, shop selection, and sync conflict handling.

## 1. Summary

This pass continued from the prior audit rather than repeating its already-applied changes. It identified and implemented additional mobile offline reliability and account-isolation improvements. It also created a comprehensive reusable master prompt for the next full-repository closure run.

This is a source-level remediation pass, not a production certification. The supplied environment did not contain project dependencies or a compatible Go toolchain, and no live database/provider credentials were available.

## 2. New findings and changes implemented

### RF-MOB-012 — Offline queue was globally shared across accounts and shops
**Severity:** P1  
**Evidence:** `RestFlow/apps/mobile/src/lib/offline/queueManager.ts` used fixed global AsyncStorage keys for the pending queue and dead-letter queue. `ShopSwitcher.tsx` also stored the active legacy shop in one global key.

**Risk:** A queued write created under one account/shop could be loaded after another user or shop was selected. This could cause wrong-context replay or accidental exposure of pending operational data.

**Implemented:**
- Pending queue and dead-letter storage are now partitioned by authenticated user ID and selected legacy shop ID.
- Active shop preference is now stored per authenticated user.
- Legacy unscoped queue/dead-letter keys are intentionally not replayed. They remain inert in storage for manual recovery/migration rather than being assigned to an arbitrary current account.
- Queue operations fail closed when no authenticated user is available.

**Files changed:**
- `RestFlow/apps/mobile/src/lib/offline/queueManager.ts`
- `RestFlow/apps/mobile/src/components/ShopSwitcher.tsx`
- `RestFlow/apps/mobile/src/features/offline/offlineStore.ts`

### RF-MOB-013 — Background sync could use a different login's token after account switching
**Severity:** P1  
**Evidence:** `apiClient.ts` attached the current Zustand/SecureStore token at request time, while the queue was loaded separately. A user switch during a sync run could make an action from the previous scope use the new current token.

**Implemented:**
- Sync captures the authenticated token at the start of the sync run.
- The captured token is explicitly pinned to each queued request.
- Sync stops processing if the active user/shop queue scope changes during the run.
- The API client preserves explicitly supplied per-request authorization headers instead of overwriting them with a later login's token.
- A delayed 401 from a request made with an old token no longer clears a newer user's session; session invalidation now requires the rejected bearer token to match the current Zustand token.

**Files changed:**
- `RestFlow/apps/mobile/src/features/offline/syncService.ts`
- `RestFlow/apps/mobile/src/api/apiClient.ts`

### RF-MOB-016 — A delayed 401 could invalidate a newer authenticated session
**Severity:** P1  
**Evidence:** The shared API response interceptor cleared SecureStore and the Zustand auth store on any 401 response that carried an Authorization header. A late response from an older queued request could therefore log out a newly authenticated account.

**Implemented:**
- The interceptor now invalidates the session only when the rejected bearer token exactly matches the current authenticated token.
- If the session cannot be confidently matched, it fails closed and does not clear the current login.

**File changed:**
- `RestFlow/apps/mobile/src/api/apiClient.ts`

### RF-MOB-014 — Any HTTP 409 response was treated as successful idempotent replay
**Severity:** P1  
**Evidence:** `syncService.ts` removed queued actions on every HTTP 409, although a conflict can represent stock contention or another business-rule failure.

**Risk:** An action could be silently discarded even though the server had not applied it.

**Implemented:**
- A queued action is now removed on HTTP 409 only when the response explicitly confirms `idempotentReplay: true` or `alreadyProcessed: true`.
- Other 409 responses remain subject to retry/dead-letter handling.

**File changed:**
- `RestFlow/apps/mobile/src/features/offline/syncService.ts`

### RF-MOB-017 — Persisted offline queue endpoints were not constrained to the API origin
**Severity:** P1  
**Evidence:** Queue records persisted an endpoint string and passed it to Axios during replay. AsyncStorage is not a trusted boundary; an absolute or protocol-relative URL could redirect a bearer-authenticated request away from the configured API origin if a malicious or corrupted record were introduced.

**Implemented:**
- New queued actions must use same-origin relative API paths.
- Persisted records are revalidated immediately before replay.
- Absolute URLs, protocol-relative URLs, and backslash URL-parser ambiguities are rejected and retained for dead-letter/manual recovery rather than transmitted.

**Files changed:**
- `RestFlow/apps/mobile/src/lib/offline/queueManager.ts`
- `RestFlow/apps/mobile/src/features/offline/syncService.ts`

## 3. Master prompt added

Added `RESTFLOW_REMAINING_GAP_CLOSURE_PROMPT.md`, a principal-engineer prompt that directs a full repository audit and implementation across:
- Tenant isolation, identity, RBAC, RLS, and security.
- Inventory/event sourcing, projections, POS, payments, production, procurement, finance.
- Decimal/money/quantity/time correctness.
- NestJS/Go endpoint and business-rule parity.
- Mobile offline replay and identity switching.
- Frontend completeness, accessibility, and performance.
- Integrations, CI/CD, observability, backup/restore, and release readiness.
- Automated test strategy, prioritized remediation, and final deliverables.

## 4. Remaining material issues carried forward

The following are not represented as fixed by this pass:

| ID | Priority | Remaining item | Why not closed here |
|---|---|---|---|
| RF-SaaS-004 | P1 | Complete subscription lifecycle, Stripe customer/price mapping, invoices, portal, webhook reconciliation | Requires product/billing decisions and provider credentials/schema migration. |
| RF-TEN-005 | P1 | Explicit active-tenant selection in Nest billing membership resolution | Requires confirming the canonical active-tenant context contract across auth, web, and API. |
| RF-OPS-006 | P1 | Full Go/Nest route and workflow replacement certification | Requires complete differential tests and staging evidence. |
| RF-REAL-007 | P1 | Socket.IO compatibility or explicit client migration | Requires deployed client contract verification and realtime integration tests. |
| RF-DATA-008 | P1 | Remaining float-based financial paths and numeric parity | Requires domain-by-domain golden cases and safe numeric migration planning. |
| RF-DB-010 | P1 | Execute tenant migrations/RLS verification on staging snapshot | No database credentials or disposable snapshot supplied. |
| RF-QA-011 | P2 | Full E2E, concurrency, load, and restore evidence | Requires dependencies, database, mobile runtime, and staging environment. |
| RF-MOB-015 | P1 | Validate endpoint allowlisting and server-side queue payload/shop binding across every offline action producer | Requires complete workflow contract tracing and executable mobile/API integration tests. |

## 5. Validation

- ZIP extraction and repository structure inspection: completed.
- Targeted source review of queue manager, offline store, sync service, API client, auth store, and shop switcher: completed.
- Confirmed no `.env`, private key, or certificate files were present in the supplied archive's filename inventory.
- TypeScript build/lint: not run; project dependencies are not installed in the supplied bundle.
- Go tests: not run; repository declares Go 1.26.0, while available toolchain is Go 1.23.2.
- Database, RLS, payment-provider, realtime, mobile device, and staging cutover tests: not run; required external environments/credentials were not supplied.

## 6. Important migration note

The old global AsyncStorage keys `restflow_offline_queue` and `restflow_offline_dead_letter` are deliberately not loaded by the new scoped queue implementation. This avoids replaying legacy operations under an arbitrary login. If those legacy records contain business-critical unsynced work, recover them only through a controlled manual process that verifies original user, tenant, shop, payload, and server idempotency state. Do not bulk-migrate them to the currently logged-in user.

## 7. Release recommendation

Keep the existing staged Nest/Go deployment strategy. Do not perform a sole-backend Go cutover or declare production certification based only on this pass. First run the full closure prompt in an environment with the required Node/Go toolchains, dependencies, disposable PostgreSQL snapshot, provider sandboxes, and staging web/mobile clients.
