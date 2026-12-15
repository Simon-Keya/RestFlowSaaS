# RestFlow Fifth-Pass Remediation Report

**Baseline:** `RESTFLOW_FOURTH_PASS_TENANT_FAIL_CLOSED.zip`  
**Pass:** Fifth engineering continuation  
**Release status:** NOT CERTIFIED — first deployment readiness is still incomplete  
**Deployment assumption:** RestFlow has not been deployed. Changes were made directly to the undeployed source and migration set; no live environment was assumed.

## 1. Work completed

### 1.1 Tenant and branch identity

- Removed the remaining NestJS `shop_id = '1'` defaults from active TypeScript services.
- Made shop identity mandatory in inventory, kitchen, refill, costing, trace, dashboard, approvals, recipes, waste, production, menu, and related operations where it had previously been optional or silently defaulted.
- Changed event-store writes to require a non-empty `payload.shop_id` before idempotency lookup or persistence.
- Enforced matching shop scope between event payloads and batch write-off / batch waste operations.
- Namespaced event idempotency keys by shop to prevent identical client keys in different shops from colliding.
- Updated direct closing-stock idempotency lookups to use the same shop-prefixed key.
- Removed the non-strict Go tenant middleware mode. Go now requires the tenant hierarchy and a valid membership/shop grant for authenticated operational requests in every environment.
- Updated Go authentication to resolve an active membership and selected shop instead of relying on a legacy shop default.

### 1.2 Multiple-organization and branch selection

- Login in both NestJS and Go now prefers the user's previous shop only when it remains active and granted; otherwise it selects an active membership/shop.
- `/me/context` returns active membership grants and excludes inactive shops.
- `ShopScopeGuard` now resolves only validated query/body hints or the explicit `X-Shop-ID` header. It does not mistake internal route UUID parameters for legacy operational shop IDs.
- The guard writes the validated shop into the request context and normalizes shop identifiers in request bodies and queries.
- Billing summary and portal lookup now use the selected tenant context instead of the first membership returned by the database.
- Removed the tenant-owner staging status mutation endpoint. Subscription state must be controlled by a future platform administration/billing workflow.

### 1.3 Recipe data isolation

- Added required `Recipe.shop_id` to the Prisma schema.
- Changed recipe-code uniqueness from global to per-shop (`shop_id`, `recipe_code`).
- Added migration `20261207100000_add_shop_scope_to_recipes`.
- Added migration `20261207110000_shop_scoped_inventory_thresholds`; the Go repository includes a matching idempotent SQL migration under `SukariBurgersGo/db/migrations/`.
- The migration backfills from `recipe_created` events, permits a single-active-shop backfill only when exactly one active shop exists, and fails rather than guessing when records remain ambiguous.
- Scoped NestJS recipe lookup, creation, update, ingredient/output operations, costing, consumption, variance, kitchen, menu, and POS recipe resolution to the selected shop.
- Scoped Go recipe CRUD, category listing, cost, availability, production, menu resolution, and costing queries to `shop_id`.

### 1.4 Realtime and offline context

- Added validated shop authorization to all NestJS WebSocket gateways and removed global event broadcasts from the audited gateways.
- Realtime connections are associated with both the authenticated user and selected shop.
- Notification delivery rooms are now user-and-shop scoped; notification recipients must have an active membership grant in the selected shop.
- Mobile socket authentication now includes the active shop and reconnects when the user switches shops.
- Mobile API, POS API, context fetch, and offline replay include the selected `X-Shop-ID` context.
- Mobile offline queue scope remains account/shop-specific and replay continues to reject unsafe absolute URLs.

### 1.5 Payment event integrity

- M-Pesa and Stripe payment initiation now require an order that exists in the selected shop.
- Payment initiation events include the selected shop and Stripe metadata includes `shop_id`.
- M-Pesa callbacks are associated with a previously recorded, tenant-scoped initiation; unknown callbacks are not written as unscoped events.
- Stripe webhook processing verifies the matching tenant-scoped payment-intent event before recording success/failure.
- Payment status events are broadcast only to the initiating shop.
- Stripe payment intents are cancelled if persistence of the corresponding initiation event fails.

### 1.6 Shared catalogue safeguards

- Inventory item suggestions and menu choice pools are filtered to stock projections in the selected shop.
- Stocked menu items must exist in the selected shop's inventory projection.
- Finished-good category assignment is blocked when the SKU is shared by multiple shops because the current `Item` category field is global.
- Moved `reorder_point` and `min_stock` to `InventoryProjection`, so thresholds are shop-specific in NestJS and Go. Legacy global values are copied only when an SKU is used by exactly one shop; ambiguous shared SKUs start with an unset threshold.
- Receiving and recipe creation no longer rewrite shared `Item` name/unit/category metadata or scale inventory projections across all shops. A unit mismatch is rejected rather than silently mutating other shops' data.
- Removed the synthetic `shop_id = '1'` fallback from the tenant hierarchy backfill script. Users with no real shop assignment receive no implicit shop grant.

### 1.7 Go deployment configuration

- Aligned Go API and worker Docker build stages on Go 1.27, satisfying the `go 1.26.0` minimum in `go.mod`.
- Production Go API configuration now requires explicit trusted `CORS_ORIGIN` values; wildcard/empty origin reflection is development-only.
- Added `X-Shop-ID` to allowed and exposed CORS headers.
- Applied the same configured origin policy to Gorilla WebSocket and Socket.IO upgrades.

## 2. Tests and verification performed

Added regression coverage for shop-scope guard behaviour, shop-namespaced idempotency lookup, Go CORS allowlisting, and WebSocket origin policy. These tests are present in the source tree but could not be executed because the Go toolchain and application dependencies are unavailable in this environment.

| Check | Result | Notes |
|---|---|---|
| TypeScript/TSX syntax transpilation | PASS | 747 source files transpiled with zero syntax diagnostics |
| Required parameter ordering scan | PASS | No required-after-optional parameter declarations found |
| Go formatting | PASS | `gofmt` applied to Go source tree |
| Go unit/integration tests | BLOCKED | Repository requires Go 1.26.0; local toolchain is Go 1.23.2 and toolchain download was blocked by DNS/network access |
| Prisma schema validation | NOT RUN | Prisma CLI and generated client dependencies are not installed in this environment |
| NestJS typecheck/build | NOT RUN | Dependencies are not installed |
| Web/mobile production builds | NOT RUN | Dependencies are not installed |
| PostgreSQL migration execution | NOT RUN | No PostgreSQL service/client is available in this environment |
| Docker image build | NOT RUN | Docker is not available in this environment |
| Live M-Pesa/Stripe verification | NOT RUN | Provider credentials and callback infrastructure are not available |

Syntax transpilation is not a substitute for a full TypeScript typecheck or application build.

## 3. Required migration order

The new recipe migration depends on the Phase 1A tenant hierarchy being present first:

1. Apply the tenant hierarchy migration and execute the updated `prisma/backfill_tenant_hierarchy.sql` only after reviewing the legacy shop-to-tenant mapping.
2. Execute `prisma/verify_tenant_hierarchy.sql` and resolve every unexpected row.
3. Apply `20261207100000_add_shop_scope_to_recipes`.
4. Apply `20261207110000_shop_scoped_inventory_thresholds` (or the matching Go SQL migration when bootstrapping through the Go migration path; do not execute the same migration set twice without checking the migration ledger).
5. Run Prisma validation and generate the client using the project's pinned dependency versions.
6. Run NestJS and Go integration tests against a disposable PostgreSQL database before using any staging or production infrastructure.

The recipe migration intentionally fails if existing recipe rows cannot be attributed to a shop. Do not replace this with a hardcoded default.

## 4. Important unresolved architecture and release blockers

### P1 — PostgreSQL Row-Level Security is not yet implemented

The application has application-layer tenant guards and shop-filtered queries, but PostgreSQL RLS policies are not enabled for the operational tables. Do not claim RLS completion. Proper RLS requires transaction-scoped tenant context to be set and cleared on every pooled connection in both Prisma and pgx paths. Enabling policies without that context would either break legitimate queries or create a false sense of security.

### P1 — Global `Item` catalogue remains a shared model

`Item.item_id` is globally unique and several catalogue attributes (`name`, `unit`, `category`, reorder thresholds, finished-good category) are still global. This pass prevents some cross-shop mutations and filters shop-facing choices, but the correct long-term design is a tenant/shop-owned catalogue or a tenant-specific item mapping table with shop-level attributes. Do not declare complete catalogue isolation.

### P1 — Full Go/NestJS behavioural parity is not certified

Recipe scope and several operational paths were aligned, but a complete endpoint/side-effect/response parity run was not possible without the full dependency and database environment.

### P1 — Financial concurrency and accounting verification remain

Payment initiation/callback scoping was hardened, but simultaneous POS, refunds, stock deductions, cash reconciliation, and provider callback concurrency have not been exercised against PostgreSQL.

### P1 — SaaS billing remains a stub

The billing API still returns a placeholder plan and does not implement Stripe customers, products/prices, subscriptions, invoices, retries, grace periods, or a real customer portal. Platform-level subscription administration is also incomplete.

### P1 — Full operational workflow and report completeness remain

POS, inventory, recipes, purchasing, receiving, production, wastage, expenses, reconciliation, and reporting still require end-to-end validation against realistic tenant data.

### P2 — First deployment and observability remain

Dockerfiles and CORS configuration were improved, but deployment, secrets, backups, restore drills, monitoring, alerts, and CI/CD have not been verified in a real environment.

## 5. Release decision

**NOT CERTIFIED.** This pass removes important fail-open defaults, closes several cross-shop query paths, scopes realtime and payment events, and adds recipe ownership to the data model. It does not certify complete RLS, full SaaS billing, full backend parity, or production readiness.
