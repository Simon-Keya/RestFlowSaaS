# RestFlow — Twenty-third-pass internal review

Date: 2026-12-10

## Scope

This pass continues from `RESTFLOW_TWENTY_SECOND_PASS_CODEBASE.zip`. It focuses on fail-closed control-plane provisioning and deployment safety checks. It does not claim completion of the broader remaining NestJS/Go migration, payment, inventory, offline POS, reporting, or parity workstreams.

## Changes implemented

1. **Control-plane migration now fails closed.** Both the NestJS Prisma migration and the Go SQL migration now raise an exception if `restflow_control_plane` is missing. They no longer silently skip grants.
2. **Control-plane role attributes are checked at migration time.** The migration rejects a role that is not LOGIN, or that has SUPERUSER, CREATEDB, CREATEROLE, INHERIT, or BYPASSRLS enabled. The intended role remains `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`.
3. **Go production startup rejects exact URL reuse.** `NewControlPlanePool` now refuses a `CONTROL_DATABASE_URL` that exactly duplicates `DATABASE_URL`.
4. **NestJS production startup rejects exact URL reuse.** `ControlPrismaService` applies the same exact-string check.
5. **Control-plane smoke test strengthened.** The SQL smoke test now verifies the role is not superuser/BYPASSRLS, does not have direct SELECT access to tenant hierarchy/Event tables, does have the intended billing-plan catalogue read, and can execute all three narrow RPCs.
6. **Deployment documentation updated.** The role provisioning order and new fail-closed behaviour are documented.

## Internal validation

- TypeScript syntax transpilation: 206 API source files, zero syntax diagnostics. This is syntax-only, not a semantic TypeScript build or NestJS test run.
- Go formatting: `gofmt -d` across all Go files produced no diff.
- Render blueprint YAML: parsed successfully; Go API and worker each declare exactly one `CONTROL_DATABASE_URL`; no duplicate environment keys in either service.
- Migration copies: NestJS Prisma migration and Go SQL migration are byte-identical.
- Migration static review: both copies contain the missing-role exception and role-attribute guard.
- Go tests attempted for repository/config/tenantdb/worker/payments/eventstore packages, but dependency modules were not cached and `GOPROXY=off` prevented downloads. No Go tests are claimed as passed.
- PostgreSQL tools/services are unavailable in this environment (`psql` and Docker are absent), so migrations and SQL smoke tests were not executed against a live database.

## Important limitation

The exact-string URL check catches the most obvious accidental reuse, but it cannot prove that two different connection strings resolve to different PostgreSQL roles. Production deployment must verify `current_user`, role attributes, and grants using the real credentials. The SQL smoke test is provided for that purpose.

## Workstreams still open

- NestJS Prisma candidate inventory remains approximately 250 candidates across 41 API source files; method-level classification and migration remain incomplete.
- Go API multi-statement transaction adoption and atomicity review remain incomplete.
- Subscription invoicing, allocation, settlement, refunds, reversals, dunning, and provider synchronization remain incomplete.
- Inventory ledger coverage, paired transfer reversals, and multi-output expiry remain incomplete.
- Full Go/NestJS route, DTO, and business-rule parity remains incomplete.
- Offline POS cross-platform durable outbox, device-bound authentication, replay guarantees, and conflict-resolution UI remain incomplete.
- Reporting and SaaS administration workflows remain incomplete.
- PostgreSQL-backed integration, RLS, tenant-isolation, security, and concurrency tests remain unexecuted.
- Control-plane separation is still partial; only specific callback/billing/job paths have been moved to the separate connection/RPC pattern.

## Release status

**NOT RELEASE CERTIFIED.** Do not enable additional FORCE RLS policies or deploy this snapshot as production-certified. This pass improves control-plane provisioning safety but does not close the outstanding engineering workstreams or replace real database/provider validation.
