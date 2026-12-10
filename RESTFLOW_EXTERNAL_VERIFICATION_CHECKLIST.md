# RestFlow — External Verification Checklist

This list contains only checks that require infrastructure, credentials, deployment access, or physical devices. Internal code gaps are tracked in `RESTFLOW_FINAL_ENGINEERING_COMPLETION_REPORT.md` and must not be relabelled as external validation.

## 1. PostgreSQL migration and integration environment

**Required:** disposable PostgreSQL 15+ instance with the current schema and a non-owner runtime role.

- Apply all Nest Prisma migrations and Go SQL migrations in their intended order.
- Verify the finished-good batch and movement ledger schema, constraints, append-only trigger, and policy coverage test.
- Run integration tests for tenant isolation, physical batch FEFO allocation, rollback, duplicate replay, and concurrent POS/adjustment operations.
- Verify RLS remains disabled until the separate activation migration is approved and all internal adoption gates pass.
- After activation is authorized, verify tenant A, tenant B, missing scope, and malformed scope as the actual non-owner application role.

## 2. Go CI toolchain and dependency access

**Required:** CI runner with module proxy/network access and supported Go toolchain.

- Run `go test ./...`.
- Run `go build ./cmd/api` and worker build targets.
- Run static analysis and race-enabled tests for event store, tenantdb, workers, payment callbacks, and finished goods.

## 3. NestJS and mobile CI

**Required:** dependency installation and generated Prisma Client.

- Run Prisma schema validation and client generation.
- Run API semantic type checking, build, and Jest suite.
- Run mobile `tsc --noEmit` and platform builds.

## 4. Payment provider test accounts

**Required:** Stripe test credentials, Safaricom Daraja sandbox credentials, configured callback URLs, and webhook secrets.

- Test M-Pesa successful, failed, amount mismatch, phone mismatch, duplicate receipt, callback replay, and delayed callback scenarios.
- Test Stripe signature rejection, successful/failed PaymentIntent, amount/currency/order mismatch, duplicate/out-of-order webhooks, refunds, and reconciliation.
- Verify subscription invoice lifecycle and billing portal against provider test accounts.

## 5. Deployment smoke tests

**Required:** Render or target-host account, production-like environment variables, and database access.

- Deploy using the updated deployment runbook.
- Verify authentication, tenant/branch switching, staff authorization, inventory, receiving, POS, payments, reporting, subscription restrictions, and audit events.
- Verify application, provider-resolver, and worker database roles have only their intended privileges.

## 6. Physical-device offline POS

**Required:** Android/iOS test devices and a production-like API.

- Create sales offline, terminate/restart the app, restore connectivity, and verify durable replay.
- Exercise duplicate replay, partial network failures, stale price/catalogue, revoked user, closed shift, stock contention, and needs-review recovery.
- Verify no local action disappears without an auditable outcome.

## 7. Representative load and concurrency environment

**Required:** staging database and representative workload generator.

- Stress concurrent POS sales, batch receiving, finished-good adjustments, payment callbacks, projections, report exports, and worker retries.
- Measure lock waits, transaction durations, pool saturation, queue lag, and report query cost.
