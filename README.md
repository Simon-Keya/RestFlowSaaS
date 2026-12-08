# RestFlow — Final completed codebase package

Monorepo handoff containing:

- `RestFlow/` — Nest API, Next web, Expo mobile (reference + UI)
- `SukariBurgersGo/` — Go operational API
- `phase1a/` — original tenant hierarchy SQL
- Final engineering reports (this directory)

## Quick start

1. Provision Postgres; run Prisma migrations under `RestFlow/apps/api/prisma/migrations`.
2. Configure env from `RESTFLOW_FIRST_DEPLOYMENT_RUNBOOK.md` (no secrets in git).
3. Run Nest and/or Go API; point web `NEXT_PUBLIC_API_URL` at the API.
4. Before production: apply RLS with a non-owner app role; complete external checklist.

## Key new migrations

- Tenant RLS policies
- Catalogue ownership (`tenant_items`, `shop_item_configs`)
- Billing domain (`billing_plans`, `tenant_subscriptions`, `billing_invoices`)

## Documentation

- `RESTFLOW_FINAL_ENGINEERING_COMPLETION_REPORT.md`
- `RESTFLOW_FINAL_VERIFICATION_MATRIX.md`
- `RESTFLOW_EXTERNAL_VERIFICATION_CHECKLIST.md`
- `RestFlow/docs/TENANT_QUERY_CLASSIFICATION.md`
