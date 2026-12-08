# RestFlow — Seventh Pass: RLS Transaction Foundation

## Scope

This pass establishes consistent transaction-local tenant context in both backend codebases. It intentionally does **not** enable PostgreSQL RLS on operational tables: a large portion of the existing NestJS and Go services still perform independent pool/client queries, so turning policies on now would be unsafe and could cause widespread failures.

## Implemented

### Go backend

- Added `SukariBurgersGo/internal/tenantdb`.
- `SettingsFromContext` derives `user_id`, `tenant_id`, internal `shop_id`, `membership_id`, and role only from `tenant.Require`'s validated server-side context.
- `WithTenantTx` opens a pgx transaction, sets the five `app.*` settings using `set_config(..., true)` (transaction-local), executes the callback on the same transaction, and commits only on success.
- Rollback is attempted with a background context so request cancellation does not prevent cleanup.
- Added unit tests for missing context, valid scope extraction, and suspended tenant rejection.

### NestJS / Prisma backend

- Added `RestFlow/apps/api/src/common/database/tenant-transaction.ts`.
- `withTenantDatabaseScope` validates the complete trusted scope, starts a Prisma interactive transaction, sets the same five transaction-local `app.*` settings, and passes the transaction client to the callback.
- The helper documents that all protected operations must use the callback's `tx` client; it does not silently wrap or alter existing service calls.

### Security posture and documentation

- Added an RLS readiness diagnostic query at `SukariBurgersGo/db/rls_readiness_check.sql`.
- Updated the tenant/RLS gap register and first-deployment runbook with the adoption contract and explicit blockers.
- No RLS policies or `ENABLE ROW LEVEL SECURITY` statements were added. This is deliberate, not an omission.

## Critical remaining work before RLS can be enabled

1. Propagate trusted tenant scope from NestJS authentication/membership resolution into request execution and migrate all protected service operations to `withTenantDatabaseScope`'s `tx` client.
2. Migrate Go protected repositories/services from direct `pgxpool.Pool` calls to `tenantdb.WithTenantTx` or a transaction executor already carrying scope.
3. Define the protected-table inventory and per-table policy predicates (`tenant_id` and/or `shop_id`), including safe treatment of global reference/catalogue data.
4. Separate request-scoped policies from controlled system-worker policies; workers must not receive unrestricted user-facing bypass access.
5. Use a runtime database role that is neither superuser nor `BYPASSRLS`, does not own protected tables (or ensure `FORCE ROW LEVEL SECURITY` where appropriate), and cannot alter policies.
6. Add real PostgreSQL integration tests for missing context, cross-tenant reads/writes, rollback, connection reuse, concurrent tenants, and worker scope.
7. Only then enable and force RLS table-by-table, with verification queries and rollback procedures.

## Validation

- Go files formatted with `gofmt`.
- Source-level checks confirm transaction-local `set_config(..., true)` usage in both helpers.
- Go unit tests could not be executed in this environment: the repository requires Go 1.26.0 while the available local toolchain is Go 1.23.2, and automatic toolchain download is unavailable due network/DNS restrictions.
- Prisma dependencies are not installed in this extracted source bundle, so TypeScript compilation/Jest and Prisma validation were not run.
- No PostgreSQL instance was available; the diagnostic SQL was not executed.

## Release assessment

This pass provides reusable RLS transaction primitives. It does **not** certify RLS, tenant isolation at the database layer, or production readiness. Existing application-level tenant authorization remains the active protection until all call sites and database roles are migrated and verified.
