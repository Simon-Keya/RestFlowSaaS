# RestFlow Go Background Worker

Runs **heavy, offline** jobs so POS and the Nest/Go HTTP APIs stay fast.

## Job types

| Type | Purpose |
|------|---------|
| `full_projection_rebuild` | **Disabled**: current event replay also mutates physical lots; a projection-only snapshot/rebuild path is required first |
| `report_export` | CSV aggregates (sales_summary, waste_summary, variance_batches) → file path in job result |
| `nightly_reconcile_backfill` | Compare sales events vs SalesProjection; backfill missing day rows |
| `bulk_recompute_variance_consumption` | Recompute variance %/flags; aggregate true consumption from `pos_sale` stock_deductions |

Everyday POS charges, single waste posts, and short dashboard reads are **not** worker jobs.

## Database

Apply migration (or rely on worker `EnsureSchema` on start):

```bash
psql "$DATABASE_URL" -f db/migrations/20260922_background_job.sql
```

Tables: `BackgroundJob`, `ReconcileMismatch`.

## Environment

| Variable | Default | Notes |
|----------|---------|--------|
| `DATABASE_URL` | required | Tenant application credential; prefer Supabase **pooler** URL; simple protocol is forced |
| `CONTROL_DATABASE_URL` | required in production | Separate, restricted control-plane credential for BackgroundJob CRUD and trusted `shops`/`tenants` lookup. Never reuse the tenant application credential in production. |
| `WORKER_MAX_CONNS` | `3` | Keep low so Nest + Go POS keep headroom |
| `WORKER_REPORT_DIR` | OS temp | Where CSV exports are written |
| `VARIANCE_TOLERANCE_PCT` | `5` | Flag variance when \|pct\| exceeds this |
| `JWT_SECRET` | optional for worker | Auto-filled with placeholder if missing |

## CLI

```bash
# Build
go build -o restflow-worker ./cmd/worker

# Health
./restflow-worker health

# Enqueue
./restflow-worker enqueue full_projection_rebuild --shop-id=<explicit-shop-id>
./restflow-worker enqueue report_export --shop-id=<explicit-shop-id> --report_type=sales_summary --from=2026-09-01 --to=2026-09-22

# Process queue (long-running)
./restflow-worker run

# One-shot
./restflow-worker run-job <job-id>
./restflow-worker status <job-id>
./restflow-worker retry <job-id>
```

### Enqueue via SQL

```sql
INSERT INTO "BackgroundJob" (id, type, shop_id, payload, status, created_at)
VALUES (
  gen_random_uuid()::text,
  'full_projection_rebuild',
  '1',
  '{"shop_id":"1"}'::jsonb,
  'queued',
  NOW()
);
```

## Render Background Worker

1. Dockerfile: `Dockerfile.worker` (builds `./cmd/worker`)
2. Start command: `./restflow-worker run` (override image CMD if needed)
3. Env: `DATABASE_URL` for tenant data transactions plus a distinct `CONTROL_DATABASE_URL` for job queue/status and trusted tenant-hierarchy lookup.
4. The control-plane role should be limited to required queue-table operations and read-only `shops`/`tenants` lookup; it must not own tenant data tables or bypass tenant RLS.
5. Apply `20260922_background_job.sql` and all tenant hierarchy migrations before starting the production worker. Production startup checks schema and does not run DDL.
6. Plan: starter is enough for low-frequency jobs

`render.yaml` already defines a `restflow-worker` service; set:

```yaml
dockerCommand: /app/restflow-worker run
```

or change Dockerfile.worker:

```dockerfile
CMD ["run"]
```

## Safety

- Live `Append` + incremental projection on POS is **unchanged**
- Full projection rebuild is disabled because replaying ordinary handlers can mutate physical batches; do not re-enable until snapshot/replay semantics are implemented and tested
- Worker uses a **small** tenant data pool and a separately credentialed control-plane pool
- Tenant execution requires the durable `BackgroundJob.shop_id` column; payload-only and wildcard scopes are rejected
- Every tenant job resolves its active shop and tenant from the trusted hierarchy before opening a transaction-local RLS scope
- Failed jobs keep `error_message` and can be `retry`’d without rewriting the event log

### Required tenant-scope migration

Before deploying the updated worker, apply `db/migrations/20261210080000_worker_job_tenant_scope.sql`. It intentionally fails if queued/history rows have a missing, wildcard, or payload-mismatched shop ID. Repair or cancel those jobs explicitly; do not backfill authority from JSON payload. The migration makes `BackgroundJob.shop_id` non-null and enforces payload consistency.

### Physical batch consistency migrations

Before enabling the stricter stock projection path, apply `db/migrations/20261210090000_inventory_batch_event_idempotency.sql`. It fails closed if duplicate event/item/batch lots already exist; reconcile those rows rather than deleting quantities automatically.
