# RestFlow Findings Register

This register records source-backed findings from the December 2026 static audit. Status is limited to what was changed or verified in the supplied source tree.

| ID | Priority | Domain | Finding | Evidence | Remediation / next action | Status |
|---|---|---|---|---|---|---|
| RF-SEC-001 | P0 | Go tenant isolation | Projection engine previously fell back to shop `1` when event and payload tenant were absent. | `SukariBurgersGo/internal/projections/engine.go` | Require explicit tenant for inventory/financial projections; regression tests. | Fixed in source; tests blocked by unavailable Go 1.26 toolchain. |
| RF-SEC-002 | P1 | Nest CORS | Production CORS could reflect arbitrary origins when unset or wildcard while credentials were enabled. | `RestFlow/apps/api/src/main.ts` | Production deny-by-default; configure explicit allowlist. | Fixed in source; runtime config test not run. |
| RF-SEC-003 | P1 | Billing authorization | Staging tenant status mutation route lacked an environment gate. | `RestFlow/apps/api/src/modules/billing/billing.controller.ts`, `billing.service.ts` | Require explicit non-production feature flag; deny in production. | Fixed in source; Nest tests not run. |
| RF-SaaS-004 | P1 | Billing | Subscription invoices and portal remain sandbox stubs. | `billing.service.ts` | Implement customer IDs, products/prices, webhooks, invoice sync, entitlement enforcement, and reconciliation. | Open / integration and product decisions required. |
| RF-TEN-005 | P1 | Tenant context | Billing picks first active membership with `LIMIT 1`; no explicit current-tenant selection. | `billing.service.ts` | Resolve tenant from validated active membership context; add multi-membership tests. | Open. |
| RF-OPS-006 | P1 | Go parity | Go is not certified as full Nest replacement. | `SukariBurgersGo/docs/audit/REPLACEMENT_CERTIFICATION.md` | Complete live lifecycle, route parity, numeric parity, mobile, concurrency, and realtime gates. | Open. |
| RF-REAL-007 | P1 | Realtime | Native WebSocket semantic events are not Socket.IO protocol compatibility. | `SukariBurgersGo/docs/audit/NEST_CLONE_STATUS.md` | Preserve hybrid Socket.IO or migrate clients deliberately and test all namespaces. | Open. |
| RF-DATA-008 | P1 | Financial integrity | Float-based calculations and residual Nest/Go business logic differences remain. | `GO_ARCHITECTURE_AUDIT.md`, `BUSINESS_LOGIC_PARITY.md` | Build golden scenarios; migrate high-risk monetary paths to decimal with parity tests. | Open. |
| RF-MOB-009 | P1 | Offline safety | Offline queue uses a shared storage key and action records lack explicit account/shop ownership. | `RestFlow/apps/mobile/src/lib/offline/queueManager.ts` | Audit enqueue/replay/logout paths; partition or bind queue to authenticated identity and reject mismatches. | Open; verify exact replay flow before implementation. |
| RF-DB-010 | P1 | Database | Tenant migration and RLS behaviour were not executed or integration-tested in this review. | `phase1a/` scripts | Test on sanitized staging restore; verify backfill, constraints, RLS, and rollback. | External validation required. |
| RF-QA-011 | P2 | QA | Critical lifecycle and load evidence remains incomplete. | Existing audit and certification docs | Automate route contract, event replay, race, mobile offline, and realtime tests. | Open. |
