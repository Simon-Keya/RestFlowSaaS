# RestFlow Test and Release Gates

## Local checks

Run from the repository root with the exact toolchain declared by the lockfiles and `go.mod`.

### Go operational API

```bash
cd SukariBurgersGo
gofmt -w internal/projections/engine.go internal/projections/tenant_scope_test.go
go test ./internal/projections -count=1
go test ./... -count=1
go vet ./...
go test -race ./internal/... ./tests/...
go build ./cmd/api ./cmd/worker
```

### Nest API

```bash
cd RestFlow/apps/api
pnpm install --frozen-lockfile
pnpm run build
pnpm test -- --runInBand
pnpm run test:e2e -- --runInBand
```

### Web and mobile

```bash
cd RestFlow/apps/web
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm run lint
pnpm run build

cd ../mobile
pnpm install --frozen-lockfile
pnpm run lint
```

## Required integration gates

- Tenant A cannot read or mutate Tenant B data through query parameters, request bodies, path IDs, event IDs, projections, exports, or websocket subscriptions.
- A user with multiple memberships can explicitly select only an active authorized tenant; no arbitrary `LIMIT 1` membership selection.
- Suspended/cancelled tenant write policy is enforced in both Nest and Go, independent of UI state.
- Receive → POS sale → production/prep → waste → count/variance → trace is consistent across Nest and Go on the same sanitized DB snapshot.
- Two concurrent requests attempting to sell the final unit cannot both succeed.
- Repeated idempotency key and identical payload returns the same logical result; same key with changed payload is rejected; keys cannot be replayed across tenants.
- Payment callback signature, timestamp, amount, currency, order, tenant, and replay protections are tested with provider sandbox fixtures.
- Offline queue persists across restart and is bound to the same authenticated account and tenant/shop; logout/account switch cannot replay old actions under a new identity.
- Realtime clients authenticate, subscribe only to their tenant, reconnect safely, and receive expected event envelopes using the actual deployed transport.
- Database migration, backfill, verification, backup, restore, and rollback have been rehearsed on staging.

## Current review execution record

| Check | Result | Notes |
|---|---|---|
| ZIP integrity / tree inspection | PASS | Supplied bundle extracted and inspected. |
| Static code review | PASS | Focused review of architecture, CORS, billing mutation, Go projections, offline queue, and prior audit evidence. |
| Go targeted regression tests | BLOCKED | `go.mod` requires Go 1.26.0; local Go 1.23.2 attempted toolchain download but DNS/network was unavailable. |
| Go full test/build/vet/race | NOT RUN | Requires Go 1.26 toolchain and dependencies. |
| Nest build/tests | NOT RUN | Dependencies were not installed; network unavailable. |
| Web/mobile build/typecheck | NOT RUN | Dependencies were not installed; network unavailable. |
| DB migration/RLS/integration | NOT RUN | No database supplied or connected. |
| Provider sandbox / staging cutover | NOT RUN | Requires user-controlled external credentials and approval. |

## Release rule

A static source review is not a production certification. Do not perform full Go cutover until all applicable integration gates pass, the staging soak period in `RESTFLOW_GO_CUTOVER_RUNBOOK.md` is complete, and the production change receives explicit approval.
