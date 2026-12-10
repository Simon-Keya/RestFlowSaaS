# RestFlow tenth-pass remediation report

Date: 2026-12-08

## Scope completed in this pass

### 1. Receiving authorization

- The GRN controller now obtains `TenantDatabaseScope` from `TenantDbScope`, populated by the global `ShopScopeGuard` after membership and shop authorization.
- `ReceivedService` verifies that the internal shop UUID, tenant UUID, legacy operational shop ID and active shop status all identify the same branch.
- Once a tenant has any `TenantItem` rows, a GRN is accepted only for an active tenant-owned SKU, not explicitly disabled at the selected shop, and present in the shared `Item` catalogue.
- Legacy onboarding is retained only for tenants with no catalogue ownership rows.
- Authorization runs before the GRN idempotency reservation and event write.

### 2. Finished-goods authorization

- Finished-goods creation and stock adjustment now receive the trusted tenant scope.
- The same shop tuple, tenant ownership, branch availability and shared catalogue checks are applied before idempotency and writes.

### 3. Atomic related waste events

- `EventStoreService.appendEvent` accepts an internal `related_waste_event` payload.
- The parent event and related `waste_recorded` event are inserted in the same Prisma transaction.
- The related waste projection is attempted after commit, alongside the parent projection.
- GRN rejected quantities now use this mechanism instead of a separate `WasteService.recordWaste` call.
- Waste-related negative finished-goods adjustments use the same mechanism instead of a separate waste write.

### 4. Tests

- Added focused service tests for catalogue-managed receiving and finished-goods authorization: unowned SKU, shop-disabled SKU, legacy onboarding and invalid shop scope.
- Changed/new TypeScript files passed `typescript.transpileModule` syntax checks.

## Important limitations (not certified)

- Syntax transpilation is not a semantic TypeScript type-check. Nest build and Jest have not run because API dependencies/generated Prisma client are not installed in this environment.
- No PostgreSQL integration test has proved atomic rollback, idempotent replay, RLS isolation or projection rebuild.
- `EventStoreService` now accepts a trusted scope for the GRN/finished-goods call sites, sets transaction-local context inside the durable event transaction, and runs the related projection refresh in a separate scoped transaction. Other event call sites still do not consistently pass scope; do not enable RLS yet.
- Receiving still has legacy shared-Item auto-creation for tenants not yet onboarded to catalogue ownership.
- Physical finished-goods batch quantity enforcement remains incomplete; the adjustment event is not yet shown to be constrained by a locked batch balance.
- The broader adoption inventory remains partial: 43 Nest and 36 Go candidate files were identified in the prior inventory; not all have been migrated to tenant transaction helpers.
- Worker-per-tenant/shop scope, Go/Nest parity, billing provider lifecycle, M-Pesa/Stripe live callbacks, offline replay security, operational reporting parity and deployment tests remain unverified or incomplete.

## Release decision

NOT CERTIFIED. Keep RLS disabled until protected query paths and workers use trusted transaction-local scope and PostgreSQL negative isolation tests pass under a non-owner application role.

### 5. Expiry worker tenant scope

- `ExpirySweepProcessor` now resolves the selected active shop and tenant before processing a job.
- Batch reads, expiry refresh reads and inventory projection updates execute in one `withTenantDatabaseScope` transaction with a worker-specific scope.
- Added tests for transaction-local scope establishment and inactive-shop rejection.

### 6. RLS rollout safety correction

- Removed both `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY` from the current tenant, operational, catalogue and billing migration sources in both Nest and Go trees. Policy definitions remain authored but dormant.
- This corrects a dangerous mismatch: the prior report instructed operators not to FORCE RLS before adoption, while the migration files actually forced it immediately.
- RLS is not activated by these migrations. Policy definitions remain dormant until every protected path and worker has been migrated and verified. A later controlled activation migration must enable RLS; FORCE must be a separately reviewed decision.
- This is a rollout safety measure, not a claim that all query paths are protected. Do not enable FORCE RLS until all request and worker paths are scoped and negative tests pass.

### 7. Billing tenant selection and Stripe portal

- `BillingService.requireAdmin` now requires the explicitly selected tenant ID and constrains membership lookup to that tenant instead of selecting the user's first active membership.
- Controller/service signatures now agree for subscription and portal calls.
- Replaced the null-URL placeholder with a real Stripe Billing Portal session creation call using the stored customer ID.
- Portal return URLs must share the origin of configured `BILLING_RETURN_URL`; production requires HTTPS. The configured URL is required before enabling the portal.
- Added focused tests for explicit tenant selection and fail-closed membership checks.
- Stripe credentials, a linked customer and a configured return URL remain external prerequisites for a live provider test.

### 8. Payment callback verification

- M-Pesa initiation now persists the integer KES amount actually sent to Safaricom, so callback reconciliation compares like-for-like values.
- A provider-success callback is not treated as a successful payment when the amount is absent/mismatched or a supplied callback phone conflicts with the initiating phone.
- A successful M-Pesa receipt already associated with a different order is not applied to the new order.
- Stripe `payment_intent.succeeded` is accepted only when amount, currency and order metadata match the recorded intent. A mismatch is recorded as `stripe_payment_verification_failed` and broadcast as failed rather than paid.
- Extracted pure verification helpers and added focused unit tests.


### 9. Scoped event store and projection execution

- Added reusable `setTenantDatabaseScope` for an already-open Prisma transaction.
- `EventStoreService.appendEvent` now accepts an optional trusted scope, applies it before its idempotency check and durable event writes, and uses the same scope for post-commit projection updates.
- `IdempotencyService.check/enforce` now accept the optional trusted scope; receiving and finished-goods pass it.
- `ProjectionEngineService` now uses `AsyncLocalStorage` rather than a mutable singleton transaction-client field, preventing concurrent projection calls from accidentally sharing each other's transaction client.
- Added a concurrency-context isolation test. Remaining event-producing services still need to pass trusted scope before RLS activation.
