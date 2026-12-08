# Tenant query classification

## Intentionally unscoped (justified)

| Area | Reason |
|------|--------|
| Auth login / password verify | Pre-tenant; identifies user |
| Health checks | No tenant |
| Prisma migrations / seeds | Admin/migration role |
| Billing plan catalogue read | Global reference `billing_plans` |
| Global `Item` reference read | Shared taxonomy; commercial overlay is `tenant_items` |
| Worker jobs with explicit shop loop | Must set scope per shop iteration before queries |

## Must use tenant transaction scope

| Area | Tables |
|------|--------|
| Inventory projections/batches/movements | shop_id legacy |
| Events / event store | shop_id |
| Recipes (shop-scoped) | shop_id |
| Memberships / membership_shops | tenant_id |
| Shops | tenant_id |
| Tenant items / shop item configs | tenant_id / shop UUID |
| Tenant subscriptions / invoices | tenant_id |
| POS / payments / waste / production / receiving | shop-scoped ops |

## Adoption status (ninth pass)

- Helpers: `tenantdb.WithTenantTx` (Go), `withTenantDatabaseScope` (Nest) — present
- ShopScopeGuard attaches `tenantDatabaseScope` — present
- Inventory Go: `requireShopID` prefers tenant context — present
- RLS policies migration `20261208120000_tenant_rls_policies` — present
- Full mechanical rewrite of all 43 Nest / 36 Go files: **PARTIAL** — services still use pool/prisma with application-level shop filters; RLS provides defense in depth once policies are applied and connections use non-owner roles

## Before enabling FORCE RLS in a live environment

1. Application DB role ≠ table owner (or FORCE is intentional).
2. Every request path that touches protected tables runs inside WithTenantTx / withTenantDatabaseScope.
3. Workers set scope per tenant/shop.
4. Negative isolation tests pass on a disposable database.
