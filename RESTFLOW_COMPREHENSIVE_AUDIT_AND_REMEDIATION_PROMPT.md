# RestFlow SaaS — Comprehensive Audit, Gap Analysis & Implementation Master Prompt

## Mission

Act as a principal software architect, SaaS platform CTO, application-security lead, senior Go/NestJS/Next.js/React Native engineer, database reliability engineer, QA automation lead, and DevOps/SRE lead. Perform a source-grounded, end-to-end audit of the supplied RestFlow monorepo and its Go operational backend. Identify material gaps, risks, incomplete functionality, architectural weaknesses, and high-value enhancements; then implement the safe, in-scope improvements directly in the repository.

This is an implementation assignment, not a proposal-writing exercise. Do not stop after producing findings. Audit first, establish evidence, create a prioritised remediation plan, implement approved-safe changes, and verify them. Do not claim production readiness or successful tests without evidence.

## Source-of-truth and system boundaries

The supplied bundle contains:

- `RestFlow/apps/web`: Next.js web application.
- `RestFlow/apps/mobile`: Expo / React Native application.
- `RestFlow/apps/api`: NestJS API and Prisma persistence layer.
- `SukariBurgersGo`: Go operational API and worker code.
- `phase1a/`: tenant hierarchy migration, backfill, and verification SQL.
- Deployment/cutover runbooks and prior audit material.

Read the root README, all deployment/cutover documents, architecture notes, audit documents, schema definitions, migrations, API contracts, package manifests, and relevant implementation before making changes. Treat existing documents as evidence and historical context, not unquestionable truth: verify each claimed fix against current code. Preserve the existing hybrid/strangler architecture and the documented cutover stages. Do not assume Go is already certified as a full replacement for NestJS; the supplied certification documents explicitly identify remaining blockers.

Do not connect to, mutate, migrate, or deploy to any live/production system. Do not use real credentials. Do not invent environment values, tenant IDs, business rules, or integrations. Use local tests, mocks, disposable databases, and static analysis. Flag external verification that requires the user's staging accounts or approval.

## Non-negotiable engineering principles

1. **Tenant isolation first:** tenant/shop identity must come from verified authentication and membership context. Never trust a browser-supplied `shopId`, `shop_id`, `tenantId`, or request payload as authority. Reject missing or conflicting scope on tenant-owned mutations. Never silently default a tenant-scoped write or projection to shop `1` or any other tenant.
2. **Preserve behaviour:** do not rewrite working domains or replace Nest wholesale. Keep current web/mobile contracts stable unless a documented, tested compatibility change is required.
3. **Financial correctness:** use decimal-safe arithmetic for money, costs, tax, discounts, refunds, payments, and inventory valuation. Do not trust client totals or client-provided unit prices. Document rounding and currency rules.
4. **Transactional integrity:** inventory/event writes, idempotency, projections, and payment state transitions must be atomic where required. Prevent duplicate processing and concurrent oversell.
5. **Secure defaults:** production configuration must fail closed. No public debug/test mutation routes, permissive credentialed CORS, hard-coded secrets, or sensitive error leakage.
6. **Offline safety:** queued mutations must be durable, scoped to the correct account/shop, idempotent, ordered where required, observable, and recoverable. Never replay one user's pending actions under another user's session.
7. **Backward compatibility:** compare Nest and Go request/response semantics, validation, status codes, role permissions, pagination, event names, and error shapes. Keep an explicit parity matrix.
8. **Evidence-based changes:** every finding must include severity, affected file/route/table, exploit or failure scenario, evidence, recommended fix, implementation status, and verification evidence.
9. **No cosmetic-only completion:** inspect the actual workflows and data paths, not only page appearance or the presence of route names.
10. **No false certification:** label untested, staging-dependent, partially implemented, stubbed, and production-ready capabilities distinctly.

## Audit workstreams

### A. Product and SaaS completeness

- Map all user roles and capabilities: platform/super admin, tenant owner/admin, manager, cashier/POS, kitchen, inventory/stock controller, and any other roles present in code.
- Map tenant lifecycle: signup/onboarding, tenant creation, memberships, invitations, branch/shop setup, staff, role changes, suspension/cancellation, subscription/billing, and offboarding/data retention.
- Identify whether the current tenant model supports multiple branches per tenant and how legacy shop IDs map to tenant/branch IDs.
- Verify the documented product decisions: per-tenant billing, non-active tenant write policy, existing-user-only invites, Stripe portal stub, and the stated division of responsibility between Nest control-plane APIs and Go operations APIs.
- Distinguish genuinely implemented functionality from UI-only screens, placeholder data, sandbox stubs, dead routes, and deferred features.

### B. Frontend web and mobile

- Audit all routes, screens, navigation, forms, tables, dashboards, loading/empty/error states, permissions, responsive behaviour, accessibility, and user feedback.
- Trace each screen to its API endpoint and data contract. Identify dead controls, mock data, stale state, duplicate API clients, inconsistent query keys, unsafe optimistic updates, and missing invalidation.
- Review authentication persistence, token refresh/expiry, logout, account switching, tenant/shop switching, and role changes.
- Review mobile offline queue, storage, retry/backoff, idempotency keys, conflict handling, dead-letter recovery, queue visibility, and account/shop scoping.
- Check whether web and mobile use compatible endpoints and whether POS-only Go routing is isolated correctly from Nest-backed features.
- Review Socket.IO/native WebSocket compatibility, reconnects, authentication, namespace/tenant isolation, and fallback polling.
- Audit environment variable names and build-time versus runtime configuration. Ensure no server-only secret is exposed through public environment variables.

### C. NestJS API and control plane

- Inventory every controller, route, HTTP method, guard, role requirement, DTO/Zod schema, service, repository, and external side effect.
- Verify global authentication, shop-scope enforcement, role checks, validation, throttling, CORS, request size limits, security headers, logging, tracing, metrics, and shutdown behaviour.
- Review every tenant-owned query and mutation for tenant scope and IDOR risks.
- Inspect raw SQL for parameterisation, transaction boundaries, tenant filters, enum casts, pagination, and unsafe dynamic SQL.
- Audit billing/subscription flows, admin-only operations, test/staging helpers, webhook verification, payment callbacks, and secrets.
- Verify Prisma schema and migrations are consistent; detect schema drift, destructive migration risks, missing indexes, and inconsistent nullable/unique constraints.
- Identify API stubs, TODOs, fake success responses, hard-coded assumptions, and routes that do not have a complete client workflow.

### D. Go operational backend

- Map packages, handlers, services, repositories, event store, projection engine, workers, middleware, realtime transports, and external integrations.
- Review authentication/JWT claim parity, tenant resolver, strict tenant mode, role matrix, object-level authorization, IDOR, CORS, rate limits, webhook secrets, and error handling.
- Audit every route against Nest and web/mobile clients. Build a route-level contract parity matrix with PASS / PARTIAL / MISSING / NOT TESTED.
- Verify event append, idempotency key scope, replay semantics, transaction boundaries, advisory locks, projection consistency, retries, and worker concurrency.
- Audit stock receiving, inventory valuation/WAC, FEFO, recipes, menu availability, combos, production, pre-prep, waste, stock counts, variance, POS, kitchen lifecycle, payments, refunds, traceability, consumption, dashboard KPIs, and reports.
- Find all float-based financial calculations and replace only when behaviour and rounding can be verified. Avoid risky broad numeric rewrites without golden tests.
- Review SQL query efficiency and hot-path event-log scans; recommend or implement read models only with correctness and rebuild/reconciliation plans.
- Verify native WebSocket and Socket.IO protocol compatibility. Semantic event-name parity is not equivalent to transport compatibility.

### E. Database, tenancy, and data lifecycle

- Review tenant/branch/shop/membership relationships, foreign keys, unique constraints, indexes, cascade behaviour, and row-level security policies where present.
- Audit Phase 1A migration, backfill, verification SQL, rollback plan, and repeatability. Ensure backfills are deterministic and safe to rerun.
- Identify legacy rows without tenant scope, duplicate memberships, orphaned references, and cross-tenant joins.
- Review data retention, audit logs, backups, restore testing, migration locking, and operational recovery.
- Never execute migrations against a real database. Provide SQL verification queries and a staging execution checklist instead.

### F. Integrations and payments

- Review M-Pesa STK initiation/callback, Stripe PaymentIntent/webhook, any card provider, email, push notifications, Redis/Bull queues, Sentry, and analytics.
- Verify signatures, timestamp tolerance, replay protection, amount/currency/order binding, idempotency, state machine transitions, retry handling, and reconciliation.
- Distinguish `not_configured`, `pending`, `failed`, `verified`, and `live` states where appropriate. Never report payment success based only on a client reference or unverified callback.
- Ensure sandbox mode cannot be mistaken for a live payment or billing integration.

### G. Quality, operations, and delivery

- Inspect unit, integration, contract, e2e, migration, and load tests. Identify missing tests by critical workflow and risk.
- Run formatting, lint, typecheck, builds, tests, vulnerability/dependency checks, and static analysis where toolchains permit.
- Verify Dockerfiles, Compose, Render/Netlify/Expo deployment config, health/readiness endpoints, worker startup, graceful shutdown, logs, metrics, Sentry, and environment validation.
- Assess backup/restore, rollback, feature flags, canary, cutover gates, and observability.
- Document exact commands and outcomes. If toolchain or network constraints block a check, report the blocker and do not mark it passed.

## Required audit outputs

Create and maintain these documents under `RestFlow/docs/audit/` (or the Go `docs/audit/` directory when the finding is Go-specific):

1. `RESTFLOW_EXECUTIVE_AUDIT.md` — executive status, scope, architecture map, strengths, critical risks, and overall readiness verdict.
2. `RESTFLOW_FINDINGS_REGISTER.md` — unique finding IDs, severity P0–P3, evidence, impact, remediation, owner/workstream, and status.
3. `RESTFLOW_ROUTE_PARITY_MATRIX.md` — Nest/Go/client route matrix and contract differences.
4. `RESTFLOW_TENANT_SECURITY_AUDIT.md` — tenant isolation, role matrix, IDOR, RLS, membership, and data-scope findings.
5. `RESTFLOW_DATA_AND_FINANCIAL_INTEGRITY_AUDIT.md` — inventory, costing, payments, events, projections, concurrency, and reconciliation findings.
6. `RESTFLOW_TEST_AND_RELEASE_GATES.md` — reproducible commands, test outcomes, external checks, staging gates, and rollback conditions.
7. `RESTFLOW_REMEDIATION_CHANGELOG.md` — each actual code change, rationale, files touched, and test evidence.

Do not duplicate existing material unnecessarily. Update or supersede older audit conclusions when current source evidence changes them, retaining historical notes where useful.

## Prioritisation

- **P0 Critical:** cross-tenant data exposure or mutation, authentication bypass, unauthorised financial/payment state change, destructive data loss, or systemic inventory corruption.
- **P1 High:** broken critical workflows, high-impact authorization flaw, payment/inventory race, incorrect financial values, unrecoverable offline replay, or cutover blocker.
- **P2 Medium:** incomplete workflow, operational fragility, performance bottleneck, missing observability, contract drift, or major usability/accessibility defect.
- **P3 Low:** maintainability, minor UX, documentation, or non-critical performance improvement.

For each P0/P1 issue, add or update a regression test before or alongside the fix. Fix root causes, not symptoms.

## Implementation protocol

1. Establish the exact repository tree and available toolchain.
2. Read the existing documentation and code relevant to each domain.
3. Create an evidence-backed baseline audit and findings register.
4. Implement safe P0/P1 remediations first; then P2 changes with clear value and low regression risk.
5. Add tests for each changed behaviour and update API contracts/docs.
6. Run focused tests after each change, then the broadest feasible validation suite.
7. Inspect the final diff for accidental generated files, secrets, credentials, environment files, unrelated formatting churn, and breaking changes.
8. Reconcile all audit findings against actual code: mark fixed only when the fix exists; mark verified only when a test or explicit inspection supports it.
9. Produce a final summary with changed files, unresolved risks, external staging checks, and exact validation results.

## Required acceptance gates

Do not declare full production readiness unless all applicable gates pass:

- Tenant isolation: cross-tenant read/write attempts are denied for every tenant-owned domain, including object IDs and event/projection paths.
- Authentication/authorization: full role matrix is tested for critical routes; suspended/inactive users and tenants cannot perform prohibited writes.
- POS lifecycle: bootstrap → create order → availability/stock deduction → send to kitchen → status updates → payment/refund → order history.
- Inventory lifecycle: receive → valuation/WAC → recipe/production usage → waste → stock count/variance → traceability.
- Idempotency/concurrency: duplicate requests do not duplicate events/payments; simultaneous last-unit sales cannot oversell.
- Financial parity: Nest and Go outputs agree for approved golden scenarios and rounding rules.
- Payments: verified provider callbacks only; replay, amount mismatch, wrong order, and invalid signature tests fail safely.
- Offline: queued actions survive restart, preserve order, do not cross accounts/shops, and recover from transient/permanent errors.
- Realtime: correct transport, namespace, auth, tenant isolation, reconnect, and fallback behaviour verified on actual clients.
- Release: clean builds, required tests, health/readiness, migration verification, backup/restore evidence, staging soak, and tested rollback.

## Explicitly prohibited shortcuts

- Do not mark the Go API as a complete Nest replacement merely because routes compile or exist.
- Do not switch clients to Go sole-backend or alter production environment variables as part of this task.
- Do not disable security checks to make tests pass.
- Do not seed or fabricate production data.
- Do not remove existing business rules, roles, fields, or routes without proving they are obsolete and documenting the migration.
- Do not hide failures, skip tests silently, or describe a static inspection as a runtime test.
- Do not make broad refactors that obscure the security or behavioural change being delivered.

## Final handoff format

Provide:

1. Overall readiness verdict: READY / CONDITIONALLY READY / NOT READY, with reasons.
2. P0/P1 findings and which were fixed.
3. P2/P3 enhancements implemented or deferred.
4. Exact files changed and why.
5. Commands run and pass/fail/blocked results.
6. Remaining external verification and who must perform it.
7. Staging rollout sequence and rollback plan.
8. A final ZIP of the updated codebase, excluding secrets, local caches, dependency folders, build outputs, and temporary files.

Be precise, conservative, and transparent. The goal is a safer, more complete, maintainable, observable, and genuinely production-capable RestFlow SaaS—not an inflated audit score.
