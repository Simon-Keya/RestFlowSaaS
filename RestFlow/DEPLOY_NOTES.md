# RestFlow full package (patched)

Includes original RestFlow plus:

1. **Blueprint theme** — navy sidebar + orange `#EA580C` (web + mobile)
2. **SaaS control plane S0–S3** — `MeModule`, `OrgModule`, `BillingModule`; web `/org`, `/select-shop`, shop switcher
3. **Phase 1A** SQL under `apps/api/prisma/migrations/20261106120000_tenant_hierarchy/` (+ backfill/verify scripts)

## Deploy order

1. Ensure Phase 1A tables exist on the target DB (migration already applied on RestFlow staging).
2. Deploy Nest API (`apps/api`) with env from your staging secrets.
3. Deploy web (`apps/web`) — Netlify: set `NEXT_PUBLIC_API_URL` etc.
4. Build mobile with matching `EXPO_PUBLIC_*` URLs.
5. Optionally deploy Go sole backend from the companion Go zip.

## Do not commit secrets

No `.env` with production credentials is included.
