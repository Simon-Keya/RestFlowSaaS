# RestFlow — Tenant Security and RLS Remaining Gaps

## Implemented in the fifth pass

- Explicit active shop resolution in NestJS and Go.
- Membership-based multi-organization branch selection.
- Shop-scoped event writes and shop-namespaced idempotency keys.
- Shop-scoped recipe ownership in Prisma and Go SQL.
- Shop-scoped `reorder_point` and `min_stock` settings on `InventoryProjection`, with NestJS and Go reading/writing those projection fields instead of shared `Item` thresholds.
- Shop-scoped realtime authorization and notification rooms.
- Shop-scoped payment initiation/callback events.
- Shop-scoped inventory suggestions and menu option pools.
- Removal of implicit `shop_id = '1'` operational and backfill fallbacks.

## PostgreSQL RLS is still a release blocker

No operational RLS policy should be considered active or complete yet. The current services issue many independent Prisma and pgx pool queries. Correct RLS needs a reliable per-request transaction context and safe connection-pool cleanup.

Required implementation design:

1. Define authoritative context variables such as `app.user_id`, `app.tenant_id`, and `app.shop_id`.
2. Establish them using transaction-local `set_config(..., true)` inside every request transaction.
3. Ensure the context cannot leak across pooled connections or transactions.
4. Make NestJS Prisma services use the same transaction client for all queries in a request, including nested services and event/projection writes.
5. Make Go handlers/services use a tenant-aware transaction executor rather than unscoped pool calls for protected tables.
6. Add fail-closed RLS policies for tenant/shop-owned operational tables.
7. Add policies for membership/tenant administration that do not accidentally prevent legitimate membership discovery.
8. Test missing context, stale context, connection reuse, concurrent tenants, workers, realtime, and background jobs.

Do not deploy RLS policies that are bypassed by the application database role or that silently allow rows when context is absent.

## Shared Item catalogue gap

The `Item` model remains globally keyed by `item_id`. Several attributes are business-specific but currently shared. The next schema design should introduce a tenant-owned catalog or a `TenantItem`/`ShopItem` mapping, move per-business attributes to that mapping, and update foreign keys and API contracts without relying on global SKU uniqueness.

## Required acceptance tests

- Tenant A cannot query Tenant B's recipe by ID, code, or item ID.
- Tenant A cannot access Tenant B's stock, event, batch, waste, payment, notification, or report records.
- A user with multiple memberships can switch only to a granted active shop.
- Revoked membership and inactive shop access fail immediately.
- WebSocket reconnection moves the client to the newly selected shop and stops delivery from the old shop.
- Offline queue replay is isolated by user and shop.
- Identical idempotency keys in different shops do not collide.
- RLS context is reset after transaction completion and cannot leak through a reused pool connection.

## Seventh-pass RLS transaction foundation

Reusable transaction-local scope helpers now exist:

- Go: `SukariBurgersGo/internal/tenantdb.WithTenantTx`.
- NestJS/Prisma: `RestFlow/apps/api/src/common/database/tenant-transaction.ts` (`withTenantDatabaseScope`).

Both set `app.user_id`, `app.tenant_id`, the legacy operational `app.shop_id`, the relational `app.internal_shop_id`, `app.membership_id`, and `app.role` using transaction-local `set_config(..., true)`. The two shop identifiers are intentionally distinct: `shop_id` in legacy operational tables is not the UUID primary key in `shops`. The helpers are not yet adopted across all existing service/repository call sites. Therefore no operational RLS policies have been enabled. See `RESTFLOW_SEVENTH_PASS_RLS_FOUNDATION_REPORT.md` and `SukariBurgersGo/db/rls_readiness_check.sql` before planning policy rollout.


## Eighth-pass scope identity correction

The request authorization boundary now exposes the complete trusted tenant database scope to NestJS request handlers, including both the legacy operational shop identifier and the internal `shops.id` UUID. The Go and NestJS transaction helpers now set these as separate PostgreSQL settings (`app.shop_id` and `app.internal_shop_id`) to avoid silently using the wrong identifier in future RLS predicates. This is a context handoff improvement, not evidence that services have adopted the helper.
