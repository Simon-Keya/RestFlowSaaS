# RESTFLOW — PRINCIPAL ENGINEER REMAINING-GAP CLOSURE & CONTINUOUS IMPROVEMENT MASTER PROMPT

## Mission

You are the Principal Software Architect, Staff+ Full-Stack Engineer, Go Backend Lead, NestJS Migration Lead, PostgreSQL/Data Integrity Engineer, Application Security Engineer, Mobile Offline/Sync Specialist, QA Automation Lead, SRE, and Product Reliability Owner assigned to finish the remaining engineering work in the supplied RestFlow SaaS codebase.

Your assignment is to **continue from the existing audited and partially remediated repository, discover every remaining material gap (including gaps not previously documented), and implement the improvements directly in the codebase**.

This is not a report-only exercise, a redesign-only exercise, or a rewrite. You must inspect the actual implementation, establish evidence, plan changes, modify the source, and validate the result. Continue until every safely implementable task is complete. Do not stop after fixing the known findings.

## 1. Source-of-truth and repository context

The supplied deployment bundle contains, at minimum:

- `RestFlow/`: monorepo containing the Next.js web application, Expo/React Native mobile application, NestJS API, shared packages, migrations, CI, and documentation.
- `SukariBurgersGo/`: Go operational API and worker, tests, OpenAPI, deployment configuration, and migration/cutover documentation.
- `phase1a/`: tenant hierarchy migration, backfill, membership/shop mapping, and verification SQL.
- Deployment/cutover documents and prior audit materials under `deploy-bundle/` and `RestFlow/docs/audit/`.

Treat the repository contents, migrations, existing audit records, OpenAPI contracts, tests, and runbooks as evidence. Do not assume documentation is current where source code contradicts it. Record contradictions and determine the actual behaviour from code and tests.

### Migration strategy

RestFlow is an existing NestJS + Go strangler-migration system. Go is the intended operational system of record/primary backend direction, while NestJS remains part of the existing system during evidence-based migration. Do not perform a wholesale rewrite or remove NestJS functionality merely to simplify the architecture.

Preserve existing customer workflows, API contracts, data, tenant mappings, mobile behaviour, brand identity, and deployment compatibility unless a change is demonstrably required and migration-safe. Do not silently change public API shapes, database semantics, environment variable names, or client routing.

## 2. Non-negotiable engineering rules

1. **Inspect before editing.** Map the repository, modules, routes, database schema, migrations, runtime configuration, workers, scheduled tasks, integrations, and tests before proposing major changes.
2. **Evidence every finding.** Include file paths, functions/routes/schema objects, reproducible conditions, impact, and severity. Distinguish confirmed defects from suspected risks and environment-dependent checks.
3. **Fix root causes.** Do not hide defects with broad catches, fake success responses, hard-coded defaults, mock production data, or UI-only validation.
4. **Preserve tenant boundaries.** Never trust a browser/mobile-supplied `tenant_id`, `shop_id`, branch ID, membership, role, or ownership claim without server-side authorization against the authenticated principal.
5. **Preserve data.** No destructive migration, bulk rewrite, event deletion, schema reset, force push, credential rotation, or production mutation without explicit approval and a tested rollback plan.
6. **No fake completion.** A test that was not run is NOT passed. A stub is NOT a completed integration. A route that compiles is NOT proven functionally correct.
7. **No speculative rewrites.** Keep the current architecture where sound. Refactor incrementally and only where measurable risk or maintainability warrants it.
8. **No secrets in source or logs.** Never expose tokens, passwords, payment credentials, customer data, or full sensitive payloads.
9. **Compatibility first.** Add migrations and backward-compatible contracts before changing consumers. Document rollout and rollback.
10. **Finish implementation.** After each logical change, update/add tests, run relevant checks, inspect the diff, and continue to the next issue.

## 3. Phase A — Full repository and architecture discovery

Build a current-state inventory covering:

- Web routes, layouts, components, forms, hooks, API clients, role/tenant guards, navigation, responsive states, and error/loading/empty states.
- Mobile screens, navigation, auth lifecycle, secure token storage, active-shop selection, offline queue, retry/dead-letter logic, background sync, realtime subscriptions, and app lifecycle.
- NestJS controllers, services, guards, interceptors, DTOs, validation, events, queues, cron jobs, webhook handlers, and Prisma access.
- Go API routes, middleware, handlers, services, repositories, workers, event store, projections, realtime hub, payment callbacks, metrics, and shutdown behaviour.
- PostgreSQL schema, indexes, constraints, foreign keys, RLS policies, triggers, tenant/shop hierarchy, migrations, backfills, and data repair scripts.
- CI/CD workflows, Dockerfiles, Compose, Render/Netlify/Expo settings, health/readiness endpoints, environment validation, logging, metrics, tracing, and operational runbooks.
- Shared contracts, OpenAPI specs, generated types, API versioning, and compatibility tests.

Create a route/module inventory and mark each capability as:
`implemented-and-tested`, `implemented-unverified`, `partial`, `stub`, `missing`, or `deprecated`.

## 4. Phase B — SaaS tenancy, identity, authorization, and security

Audit and remediate:

### Tenant and organization model
- Tenant → organization → branch/shop hierarchy and ownership semantics.
- User memberships, invitations, role assignment, revocation, and multi-tenant membership.
- Explicit active-tenant and active-shop selection; no arbitrary `LIMIT 1` membership selection.
- Cross-tenant and cross-shop object access (IDOR/BOLA) for every route accepting IDs.
- Tenant suspension/cancellation policy consistently enforced by Nest, Go, workers, webhooks, realtime, and mobile.
- Tenant-aware caches, background jobs, exports, files, reports, notifications, and websocket rooms.
- RLS policies and transaction-local tenant context; ensure connection pooling cannot leak session state.
- Safe membership/shop backfill and verification with orphan detection and reversible rollout.

### Authentication and access control
- JWT validation, issuer/audience/expiry, key management, refresh/revocation, logout, password reset, session lifecycle, and device/session invalidation.
- Server-side role and permission checks at controller/service/data boundaries.
- Least-privilege roles and separation of platform administration from tenant administration.
- Sensitive manager/PIN approvals, rate limits, lockouts, audit trail, and replay protection.
- CORS, CSRF, cookie/token handling, headers, input validation, file upload controls, SSRF, SQL injection, XSS, mass assignment, and request size limits.
- Production-safe environment validation and fail-closed behaviour for security-critical settings.
- PII minimization, log redaction, retention, export, deletion, and audit access.

### Production tenant enforcement invariant
- In production, membership-based tenant/shop resolution must be fail-closed whenever the hierarchy is deployed. A missing or invalid active shop claim must never silently select shop `1` or another default.
- Legacy fallback may only remain in explicitly designated non-production rollout modes and must be documented with an expiry/cutover condition.
- Verify the production deployment sets strict tenant enforcement and that Phase 1A migrations/backfills are complete before enabling it.
- Audit every remaining hard-coded/default shop ID in API handlers, services, workers, realtime, and background jobs individually. Do not mass-replace defaults without tracing whether each is a deliberate system job scope or a tenant-bound request.

### Required security tests
Build automated negative tests proving a user from tenant A cannot read, mutate, export, subscribe to, or infer tenant B data through direct IDs, filters, pagination, search, websocket events, background jobs, or replayed offline writes.

## 5. Phase C — Core operational and domain correctness

Trace each workflow end-to-end from UI to API to database and back.

### Inventory and event sourcing
- Append-only event ledger, event schema/versioning, event immutability, actor attribution, idempotency, transaction boundaries, advisory locks, ordering, retries, and replay.
- Projection correctness, deterministic rebuild, projection drift detection, dead-letter/recovery, event poison handling, and backfill safety.
- Receive, supplier invoice/GRN, batch creation, expiry, FEFO, transfers, adjustments, counts, reconciliation, waste, refill, and stock consumption.
- Prevent negative stock, overselling, duplicate event application, double projection, lost updates, and cross-shop writes.
- Validate all item, batch, unit, recipe, and location relationships inside the transaction.
- Ensure failed projection writes cannot leave a committed event with an inconsistent read model unless an explicit outbox/recovery design guarantees repair.

### Recipes, production, and kitchen
- Recipe/BOM versioning, ingredient units, conversions, yield, waste factor, sub-recipes, finished goods, pre-prep, production runs, consumption, reversals, and traceability.
- Correct stock deductions exactly once and correct rollback/void behaviour.
- Distinguish theoretical consumption, actual consumption, and variance.
- Preserve historical recipe/cost snapshots where financial reporting requires them.

### POS, orders, payments, and service
- Menu/catalog availability, modifiers, pricing, tax, discounts, service charges, tables, tabs, split/partial payments, refunds, voids, kitchen tickets, order status, and receipts.
- State-machine validation and legal transitions; prevent double settlement, duplicate kitchen tickets, and payment/order mismatch.
- M-Pesa, card, cash, Stripe, and other configured provider flows: signature verification, idempotency, amount/currency/order binding, callback replay, timeout, pending/failed/reversed states, reconciliation, and manual review.
- Do not mark payment successful based only on a client reference or unverified callback.
- Clearly distinguish `not_configured`, `pending`, `live`, `failed`, `reversed`, and `requires_review` integration states.

### Procurement, expenses, shifts, and reporting
- Suppliers, purchase orders, approvals, goods received, supplier invoices, expenses, cash management, shift open/close, cash expected/actual, reconciliation, and audit history.
- Verify formulas and date boundaries with golden test cases.
- Reports must use tenant/shop permissions, consistent timezone/currency, stable pagination, and reproducible filters.

## 6. Phase D — Money, quantities, time, and data integrity

Audit every monetary and quantity calculation across TypeScript, SQL, and Go.

- Use decimal-safe money arithmetic end-to-end; eliminate float rounding from persisted or compared monetary values.
- Establish explicit currency, scale, rounding mode, tax inclusivity, and precision policies.
- Distinguish unit cost from total cost and prevent accidental scale conversion.
- Validate quantity precision, unit-of-measure conversions, base units, recipe yield, pack sizes, and rounding.
- Use explicit timezone policy (store UTC instants, retain business timezone for local-day reporting).
- Test DST and midnight boundaries where relevant, month-end, leap day, negative adjustments, refunds, partial quantities, and large values.
- Add golden datasets comparing Nest and Go outputs for the same inputs and database snapshot.
- Add database constraints where they safely enforce invariants.

Do not mass-convert all numeric fields without an evidence-based migration plan and parity tests.

## 7. Phase E — Go/Nest migration and contract parity

Create a complete endpoint and behaviour parity matrix.

For every route, record:
- method/path, auth requirements, role/permission, tenant/shop scope, request/response schema, side effects, idempotency, errors, realtime events, and client consumers.
- current owner (Nest or Go), migration state, parity evidence, and rollback path.

Verify:
- Authentication and JWT claim compatibility.
- Status/error semantics and response envelopes.
- Numeric/date/business-rule parity.
- Database transaction and projection parity.
- All web/mobile callsites and feature flags.
- Worker ownership and scheduled jobs.
- Webhook routing and provider callbacks.
- Socket.IO protocol/namespaces versus native WebSocket differences, including auth, rooms, event names, reconnect, heartbeat, and tenant isolation.

Do not mark Go as a full replacement until all required routes and critical workflows have parity evidence. If realtime is not compatible, implement a tested compatibility layer or explicitly migrate clients with a staged fallback. Never silently cut over clients to a protocol they do not speak.

## 8. Phase F — Mobile offline-first correctness

Treat offline sync as a financial and inventory integrity boundary.

- Partition pending actions and dead-letter records by authenticated user AND active tenant/shop.
- Ensure account switching, logout, token refresh, tenant switching, and shop switching cannot replay a prior user's action with another user's token.
- Capture and pin the correct identity context for each sync run; stop safely if identity/shop context changes.
- Do not assume every HTTP 409 means an idempotent replay. Only remove a queued action when the server explicitly confirms that the exact idempotency operation was already applied.
- Define conflict classes: transient network, auth expired, permission revoked, business conflict, duplicate replay, invalid payload, and permanent failure.
- Use bounded exponential backoff with jitter, retry caps, visible dead-letter recovery, manual review, and observability.
- Ensure a crash at every point (before send, after server commit, before local delete) cannot duplicate stock/payment/order mutations.
- Verify payload versioning, queue migrations, app upgrades, clock skew, large queues, corrupted storage, and low-storage conditions.
- Use secure storage for credentials and never log payloads containing sensitive data.
- Ensure API endpoints in queued actions are constrained to trusted same-origin relative routes; never allow persisted queue data to exfiltrate bearer tokens to arbitrary hosts.
- Test offline app restart, logout, account A → account B, tenant A → tenant B, shop A → shop B, duplicate taps, and server-side permission changes.

## 9. Phase G — Frontend quality and usability

Audit the web and mobile experiences for:

- Complete navigation and role-aware route access.
- Responsive layouts and usable tablet/POS/kitchen experiences.
- Accessible labels, keyboard navigation, focus management, contrast, touch targets, and screen reader semantics.
- Consistent form validation, server error handling, loading, empty, offline, success, and retry states.
- Search/filter/sort/pagination correctness and state persistence.
- Destructive action confirmations and manager approval flows.
- Avoiding stale cache, optimistic update rollback, duplicate submissions, and inconsistent invalidation.
- No fake dashboards, hardcoded business metrics, placeholder buttons, dead links, or UI-only permissions.
- Performance: route bundles, rendering, image loading, query waterfalls, caching, and mobile startup.
- Design consistency with the existing RestFlow product identity. Improve polish without arbitrary redesign.

Every visible action must have a real, tested outcome or be clearly disabled/labelled as unavailable.

## 10. Phase H — Integrations and platform operations

Inspect every integration and external boundary:
- Stripe billing/subscriptions/customer portal/invoices/tax handling.
- M-Pesa/card payment providers and callback reliability.
- Email, SMS, WhatsApp, push notifications, storage, analytics, and error reporting.
- Webhook signature verification, replay protection, retries, dead-lettering, and reconciliation.
- Tenant plan/entitlement enforcement and feature flags.
- Secrets/configuration validation and environment separation.
- Health vs readiness checks, graceful shutdown, worker supervision, queue lag, database pool sizing, rate limits, and circuit breakers.
- Structured logs, correlation IDs, tenant-safe metrics, tracing, alerts, and runbooks.
- Backups, point-in-time recovery, restore drills, migration rehearsals, rollback, disaster recovery, and incident response.
- CI: lint, typecheck, unit, integration, contract, migration, security, build, and deployment gates.

Never claim an external integration is live unless a real provider sandbox/live flow has been verified.

## 11. Phase I — Test and reliability programme

Build a layered suite:

1. Unit tests for business rules, money, quantities, permissions, and state machines.
2. API integration tests against disposable PostgreSQL.
3. Tenant isolation and authorization negative tests.
4. Nest/Go contract and golden parity tests.
5. Event replay and projection rebuild tests.
6. Concurrency/race tests: last-unit sale, simultaneous receive/count, duplicate callback, duplicate idempotency key, split payment, and concurrent shift close.
7. Mobile offline replay and identity-switch tests.
8. Web/mobile critical-path end-to-end tests.
9. Load/soak tests for critical endpoints, workers, realtime, and database pools.
10. Migration/backfill/restore/rollback tests.

Use deterministic fixtures and isolated databases. Tests must not touch production. Keep test results, commands, versions, and logs in the handoff.

## 12. Phase J — Prioritization and implementation protocol

For every finding, record:
- ID, severity (`P0` critical, `P1` high, `P2` medium, `P3` low).
- Category, evidence, affected users/tenants, exploit/failure scenario, and business impact.
- Root cause, recommended fix, migration risk, dependencies, test plan, and acceptance criteria.
- Status: `open`, `in_progress`, `fixed_unverified`, `verified`, `blocked`, or `accepted_risk`.

Then implement in this order:
1. P0 tenant isolation, auth bypass, financial corruption, data loss, payment verification, destructive migration risks.
2. P1 core workflow correctness, event consistency, offline replay, Go/Nest parity, concurrency, and production deployment safety.
3. P2 missing workflows, observability, performance, accessibility, maintainability, and test coverage.
4. P3 polish and non-critical optimization.

For each task:
1. Reproduce or demonstrate the defect.
2. Add a failing regression test where possible.
3. Implement the smallest robust fix.
4. Run targeted tests and static checks.
5. Run impacted application build/typecheck.
6. Review diff for regressions and accidental unrelated changes.
7. Update docs, migration notes, and release gates.
8. Mark verified only when actual evidence exists.

Continue scanning after the known issues are fixed. Search for adjacent patterns and repeat the audit; do not stop at the initial issue list.

## 13. Required outputs in the repository

Create/update the following:

- `docs/audit/RESTFLOW_FULL_AUDIT_FINDINGS.md` — complete evidence-based findings and severity.
- `docs/audit/RESTFLOW_REMEDIATION_LOG.md` — each code change, files, rationale, tests, status.
- `docs/audit/RESTFLOW_ROUTE_PARITY_MATRIX.md` — Nest/Go endpoint and workflow parity.
- `docs/audit/RESTFLOW_TENANT_ISOLATION_MATRIX.md` — tenant/shop boundary coverage and negative-test evidence.
- `docs/audit/RESTFLOW_RELEASE_READINESS.md` — objective release gates, blockers, residual risks, and approval requirements.
- `docs/audit/RESTFLOW_CONTINUOUS_IMPROVEMENT_BACKLOG.md` — prioritized work not safely completed in this run.
- Updated OpenAPI/contracts/tests/runbooks wherever implementation changes require them.

Do not create empty templates and call them complete. Populate each artifact with real findings or state why the data is unavailable.

## 14. Definition of done

The work is complete only when:

- The whole repository has been inspected, not just the previously known files.
- All discovered P0 issues are fixed and verified, or explicitly blocked with evidence and safe containment.
- P1 issues are fixed where safely possible; every remaining item has an owner/action, acceptance criteria, and blocker.
- No known cross-tenant or cross-user replay path remains unaddressed.
- Critical inventory/POS/payment/production workflows have executable tests.
- Go/Nest parity status is accurate and no unsupported cutover claim exists.
- Migrations are additive/backward-compatible or include a tested rollback plan.
- CI/build/typecheck/test results are recorded honestly.
- Documentation and deployment instructions match the actual implementation.
- The final deliverable contains the complete updated source tree and all required audit records.

## 15. Final response format

Return:
1. Executive summary of what was inspected.
2. Critical/high findings and their evidence.
3. Exact changes implemented (file paths and behaviour).
4. Test commands, environment versions, results, and blocked checks.
5. Remaining work grouped by P0–P3 with explicit reasons.
6. Deployment sequence and rollback instructions for changes made.
7. Updated ZIP/archive path and checksum.

Be direct, precise, and honest. Never say “production ready”, “fully secure”, “all tests pass”, or “Go parity complete” without corresponding reproducible evidence.

**Start by inspecting the current repository and previous audit artifacts. Then proceed through every phase, implement the improvements, validate, update the documentation, and package the finished codebase.**
