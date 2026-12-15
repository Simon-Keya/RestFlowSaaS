# RestFlow — Twenty-second-pass internal review

Date: 2026-12-10

## Scope

This is an internal verification/remediation pass based on `RESTFLOW_TWENTY_FIRST_PASS_CODEBASE.zip`. It does not claim closure of the nine larger engineering workstreams and is not a production certification.

## Concrete defect fixed

- Added `CONTROL_DATABASE_URL` as a required secret environment variable to the `sukariburgers-go` Render web service in `SukariBurgersGo/render.yaml`.
- The Go API startup calls `NewControlPlanePool` and deliberately fails in production when this variable is missing. Before this change, the Render worker declared the variable but the Go API web service did not, so the API would fail during startup on that deployment blueprint.
- The API and worker now both declare exactly one `CONTROL_DATABASE_URL` entry. The secret value itself must still be configured in the Render dashboard and must point to a separately provisioned least-privilege role; the YAML declaration does not provision the role or credentials.

## Internal checks performed

1. Archive integrity: source archive extracted successfully and the prior ZIP's entries passed `unzip -t`.
2. Prisma access scanner: rerun against the extracted source; result remains **250 Prisma candidates across 41 API source files**. The candidate inventory is not a vulnerability count and does not indicate that those paths are all migrated.
3. TypeScript syntax: transpile-only check across **206 API TypeScript files**, zero syntax diagnostics. This is not semantic type-checking, dependency resolution, Nest build, lint, or tests.
4. Go formatting: `gofmt -d` across the Go source tree produced no formatting differences.
5. Go package/test discovery: `go list ./...` enumerated package names but dependency loading failed because required modules were not cached and `proxy.golang.org` was unreachable. No Go package tests are claimed as passing.
6. Migration consistency: NestJS Prisma migration and Go SQL migration copies for `20261210120000_payment_control_plane_rpcs` are byte-identical (2,859 bytes).
7. Render blueprint: YAML parsed successfully; both `sukariburgers-go` and `sukariburgers-go-worker` contain exactly one `CONTROL_DATABASE_URL` declaration and no duplicate environment keys were found in those service definitions.
8. Startup wiring: inspected `cmd/api/main.go` and `cmd/worker/main.go`; both create a separate control-plane pool and close it on shutdown. The payment service receives the API's control pool.

## Findings that remain open

- The control-plane SQL migration conditionally grants function execution only if `restflow_control_plane` exists at migration time. If the role is created after the migration, the conditional block silently skips those grants. Deployment must provision the role before migration or run an explicit grants step afterwards. This pass did not provision database roles or execute SQL.
- The control-plane database URL must use a distinct credential with only the intended function execution and required catalogue read privileges. A separate environment variable alone does not prove role separation.
- The NestJS Prisma inventory remains 250 candidates across 41 files; method-by-method tenant ownership classification and migration remain incomplete.
- Go API multi-statement transaction adoption and full route/DTO/business-rule parity remain incomplete.
- Recurring subscription invoicing, payment allocation, refunds/reversals, settlement, dunning and provider synchronization remain incomplete.
- Paired transfer reversal, exhaustive inventory movement ledger coverage and multi-output expiry remain incomplete.
- Offline conflict-resolution UI, device-bound authentication and complete cross-platform durable outbox remain incomplete.
- Full reporting and SaaS administration remain incomplete.
- PostgreSQL-backed migration, RLS, tenant isolation, concurrency and integration tests remain unexecuted because no PostgreSQL service/client is available in this environment.
- Stripe and M-Pesa live provider verification remains external and was not performed.

## Release status

**NOT RELEASE CERTIFIED.** Do not enable additional FORCE RLS policies or deploy this snapshot as production-certified. The Render blueprint correction removes one known startup configuration defect, but the remaining work and database/provider validation are still required.
