# RestFlow — Final Verification Matrix

| Workstream | Requirement | Status | Evidence | Test | Result | Remaining |
|------------|-------------|--------|----------|------|--------|-----------|
| A | Tenant TX helpers | COMPLETE | `tenantdb/transaction.go`, `tenant-transaction.ts` | unit (env) | BLOCKED toolchain | Full call-site adoption |
| A | Inventory trusted shop | COMPLETE | `requireShopID` | static | PASS static | — |
| A | All services use TX | PARTIAL | classification doc | — | — | Migrate remaining files |
| B | RLS policies authored | COMPLETE | `20261208120000_tenant_rls_policies.sql` | apply on disposable DB | EXTERNAL | Apply + role split |
| B | Negative isolation | EXTERNAL | test SQL notes | disposable Postgres | EXTERNAL | — |
| C | Catalogue ownership | COMPLETE | schema + migration | prisma validate | EXTERNAL | Seed tenant_items |
| D | Financial formulas | COMPLETE — external verification pending | prior golden path docs | L0–L4 | prior PASS on staging | Re-run on final build |
| E | Billing domain | COMPLETE | models + service | code review | PASS static | Stripe live |
| E | Fake portal removed | COMPLETE | throws if no config | static | PASS | — |
| F | Parity matrix | PARTIAL | prior audits | contract tests | prior | Re-run CI |
| G | Frontend alignment | COMPLETE — external verification pending | org UI, switcher, theme | deploy | EXTERNAL | — |
| H | Offline foundations | COMPLETE — external verification pending | prior mobile isolation | device | EXTERNAL | — |
| I | Worker tenant scope | PARTIAL | workers listed in inventory | — | — | Set scope per job |
| J | Fail-closed tenant | COMPLETE | resolver + guard | prior tests | prior | — |
| K | Migrations coherent | COMPLETE | ordered SQL under prisma + go/db | migrate deploy | EXTERNAL | — |
| L | CI workflows | COMPLETE | `.github/workflows/*` | GHA | EXTERNAL | — |
| M | Docker / runbook | COMPLETE — external verification pending | Dockerfiles, FIRST_DEPLOYMENT_RUNBOOK | render deploy | EXTERNAL | — |
