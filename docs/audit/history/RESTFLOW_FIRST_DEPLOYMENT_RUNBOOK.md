# RestFlow — First Deployment Runbook

> The previous staged NestJS-to-Go cutover sequence is deprecated. RestFlow has not been deployed; use this runbook for the first deployment. Do not configure `TENANT_STRICT=false`: Go tenant membership enforcement is mandatory in every environment.

## 1. Before first deployment

- Verify the final PostgreSQL schema and migration order.
- Apply the NestJS/Prisma migrations, including `20261106120000_tenant_hierarchy` and `20261207090000_remove_legacy_shop_id_defaults`.
- Run `phase1a/backfill_tenant_hierarchy.sql` only where legacy records/users exist and review `phase1a/verify_tenant_hierarchy.sql` output.
- Confirm the four tenant hierarchy tables exist and the migration is complete.
- Generate Prisma Client from the canonical `RestFlow/apps/api/prisma/schema.prisma`.
- Set unique, strong JWT and provider secrets. Do not copy example credentials.
- Configure explicit `CORS_ORIGIN` allowlists.
- Configure the same JWT signing secret across NestJS and Go while both APIs are active.
- Build and test NestJS, Go, web and mobile before publishing.

## 2. Tenant enforcement

Go API tenant enforcement is always strict. There is no `TENANT_STRICT` rollout switch.

- Every authenticated operational request must resolve to an active membership and branch.
- The JWT shop is the initial selected branch.
- Multi-membership Go clients may select another authorized branch with `X-Shop-ID`; the Go resolver validates the membership on every request.
- NestJS clients may provide a shop hint through supported query/body fields; `ShopScopeGuard` validates it against `memberships` and `membership_shops`.
- OWNER/ADMIN does not bypass membership. Platform-level administration requires a separate explicit platform authorization model.
- Requests without a valid shop selection fail closed.

## 3. First deployment sequence

1. Provision PostgreSQL and apply migrations.
2. Verify tenant hierarchy tables and indexes.
3. Deploy NestJS API and Go API with production configuration.
4. Deploy web frontend with the intended API base URL.
5. Build and distribute mobile only after API contract checks pass.
6. Run account registration and verify it creates a distinct tenant, Main Branch, OWNER membership and membership-shop grant.
7. Create a second test business and prove it cannot read or mutate the first business's data.
8. Verify POS, receiving, inventory, production, payments, reports, realtime and offline sync in a disposable test tenant.
9. Verify worker jobs require explicit shop scope.
10. Only then enable real customer onboarding.

## 4. Required release gates

- Go unit/integration tests pass on the repository's required Go 1.26.0 toolchain.
- Prisma format/validate/generate and NestJS typecheck/build pass.
- PostgreSQL RLS and tenant-context tests pass before claiming RLS protection.
- Cross-tenant negative tests pass for HTTP, realtime, workers and offline replay.
- Go/NestJS parity tests pass for all routes moved to Go.
- Payment provider sandbox callbacks and reconciliation pass.
- Database backup and restore rehearsal is documented.
- No test uses production credentials or real customer data.

## 5. Deployment status

No deployment is assumed or represented as completed by this runbook. All external provisioning, DNS, provider credentials, app-store distribution and live payment verification remain explicit deployment tasks.

## Sixth-pass tenant grant integrity migration

After applying and verifying the Phase 1A tenant hierarchy and the fifth-pass recipe/inventory migrations, apply `20261208100000_membership_shop_tenant_integrity` through the selected migration authority. Do not apply both the Prisma and Go copies to the same database independently. The migration first checks for existing cross-tenant `membership_shops` grants and intentionally aborts if any are found; investigate and repair those rows explicitly before retrying.

## RLS rollout gate (seventh-pass update)

- Do not enable RLS on operational tables yet. The seventh/eighth passes add reusable transaction-local context helpers and attach the validated NestJS request scope. Existing NestJS and Go query paths have not all been migrated to them. The helpers expose `app.shop_id` for the legacy operational identifier and `app.internal_shop_id` for the `shops.id` UUID; do not interchange them.
- Review `RESTFLOW_SEVENTH_PASS_RLS_FOUNDATION_REPORT.md` and run `SukariBurgersGo/db/rls_readiness_check.sql` using the actual runtime database role.
- The application runtime role must not be superuser or `BYPASSRLS`; table ownership and `FORCE ROW LEVEL SECURITY` must be addressed explicitly.
- Adopt the transaction helpers for every protected read/write, including nested service calls, events, projections, realtime persistence, and workers. Then add PostgreSQL integration tests and enable policies incrementally.

## Eighth-pass tenant scope identity correction

- `ShopScopeGuard` now attaches a server-derived `tenantDatabaseScope` for future Prisma transaction adoption. It includes both the legacy operational shop identifier and internal `shops.id` UUID.
- Go and Prisma transaction helpers set `app.shop_id` to the legacy operational identifier and `app.internal_shop_id` to the internal UUID. RLS policies must use the setting that matches each table's actual foreign-key/identifier type.
- Review `RESTFLOW_RLS_TRANSACTION_ADOPTION_INVENTORY.md` and `RESTFLOW_EIGHTH_PASS_SCOPE_HANDOFF_REPORT.md`. Its source-level counts are candidates for review, not proof that every listed call is tenant-owned.
