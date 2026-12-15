# RestFlow — Twenty-fourth-pass internal review

Date: 2026-12-10

## Scope

Continued from the twenty-third-pass source archive. This pass concentrated on offline queue safety, endpoint contract validation, and a stronger Prisma tenant-access regression inventory. It does not claim the remaining platform workstreams are complete.

## Changes implemented

### 1. Offline queue hardening

- Added exact module/method/endpoint allowlisting for the eight mobile offline enqueue callsites. Payment and menu writes are explicitly not allowed offline.
- Made stable idempotency keys mandatory for newly queued actions and validated them again during replay.
- Corrected the waste offline endpoint from `/waste` to `/waste/record`; the former did not match the NestJS controller route.
- Generic HTTP 409 responses remain conflicts, not proof of replay. Only explicit server idempotency replay markers permit queue acknowledgement.
- ConflictResolver no longer chooses automatic discard for inventory 409s or generic 4xx responses; it routes them to merge/manual resolution.
- Dead-letter recovery copy is persisted before active-queue removal, avoiding a crash window that could lose an action.
- Idempotency fingerprints include module and endpoint as well as the key.

### 2. Offline endpoint contract CI

- Added `apps/mobile/scripts/check-offline-queue-policy.cjs`.
- It parses all mobile `addAction` callsites, resolves `API_ENDPOINTS.POS_CREATE_ORDER`, checks exact queue allowlist entries, and confirms a corresponding NestJS POST route exists.
- Added `npm run check:offline-policy` and wired it into the mobile CI job.
- Current result: all 8 discovered callsites pass.

### 3. Prisma tenant-access audit and regression guard

- Added `audit-prisma-scope-detailed.cjs`, preserving the existing 250-call inventory while classifying 245 direct tenant Prisma candidates and 5 control-plane calls.
- Added a detailed JSON inventory with source file, line, method, connection and operation.
- Added `check-prisma-scope-baseline.cjs` and `npm run check:prisma-scope-baseline`, failing CI if direct tenant Prisma calls rise above the current baseline of 245.
- Wired the guard into API CI.
- Added method-level review guidance and top candidate-file counts.

The guard prevents regressions; it does not approve the existing 245 direct-call backlog. The 5 control-plane calls still need grants reviewed individually.

## Validation

- TypeScript syntax transpilation: **296 API and mobile `.ts`/`.tsx` files, zero syntax diagnostics**. This is not semantic type-checking or a production build.
- Prisma candidate inventory: **250 calls across 41 files**; 245 direct tenant candidates, 5 control-plane review candidates.
- Prisma baseline guard: passed at baseline 245.
- Offline endpoint contract: passed, 8/8 enqueue callsites match allowlist and NestJS POST routes.
- Go formatting: clean.
- Go tests attempted for sync, worker, tenantdb, payments and eventstore packages; blocked because required modules are not cached and dependency downloads are unavailable in this environment.
- PostgreSQL migrations, RLS, isolation and concurrency tests remain unexecuted because no PostgreSQL service/client is available.
- Mobile/API full dependency-backed type-check and build were not run because project `node_modules` are not present in this environment.

## Remaining internal work

- Method-by-method classification and migration of the 245 direct tenant Prisma candidates.
- Grant-by-grant verification of the 5 control-plane calls.
- Full Go API transaction adoption and multi-statement atomicity review.
- Full subscription invoicing, allocation, settlement, refunds, reversals, dunning and provider synchronization.
- Inventory ledger completeness, paired transfer reversals and multi-output expiry.
- Full Go/NestJS route, DTO and business-rule parity.
- Complete offline POS conflict-resolution UI, device-bound auth and end-to-end replay tests.
- Reporting and SaaS administration workflows.
- PostgreSQL-backed integration, security, concurrency, RLS and tenant-isolation tests.

## Release status

**NOT RELEASE CERTIFIED.** This pass closes specific offline queue safety gaps and adds CI regression controls. It does not complete the wider backlog or establish production safety without live PostgreSQL/provider/device validation.
