# RestFlow — Nineteenth-Pass Implementation Report

Date: 2026-12-10

## Scope

This pass tightens physical batch quantity consistency in the Go inventory projection path. It continues from the seventeenth-pass source archive plus the eighteenth-pass worker changes.

## Implemented

- `fefo.ConsumeStock` now rejects a request when the available physical lot ledger cannot cover the complete requested quantity, treats missing batch storage/query failures as hard errors, checks every locked-lot update, and serializes synthetic-lot seeding. Previously it could return a partial consume while callers continued to update projection quantities; callers now receive an error and the enclosing transaction must roll back.
- Per-shop/item advisory transaction locks now serialize stock increases, deductions, expiries and stock counts around WAC and physical-lot changes.
- Waste projection processing now consumes physical lots through FEFO and updates the stock projection through the same strict deduction path.
- Expiry processing now enumerates actual `InventoryBatch` rows with positive remaining quantity rather than original receipt events, so it expires only the quantity still physically present. It passes the exact source batch ID into the event, locks that lot, verifies remaining quantity, updates it, and requires the projection decrement to succeed. It no longer silently floors an under-stocked projection to zero.
- Closing-stock-count processing now reconciles physical lot totals to the counted quantity: it FEFO-drains excess lots or creates a stable count-reconciliation lot for a positive difference before updating the projection.
- Negative finished-goods adjustments now consume physical lots through FEFO; positive adjustments create a physical batch through the stock-increase path.
- Finished-goods/receipt stock-increase projection now fails the transaction if its physical `InventoryBatch` write fails instead of logging and committing projection-only stock.
- Generated batch references are stable per source event. Multi-output production uses a distinct stable batch reference per output line.
- Added a partial unique index migration for `(event_id, item_id, batch_number)` to prevent duplicate physical lots during replay. The migration deliberately aborts if historical duplicate keys exist; it does not guess which quantities to delete.
- Disabled the Go full projection-rebuild job. Replaying ordinary event handlers is not projection-only and can mutate physical batches a second time; re-enable only after a snapshot/rebuild implementation is designed and tested.
- Wired the Go worker EventStore to the projection engine so expiry events append and project atomically under the worker's trusted tenant scope.

## Required migrations

- `db/migrations/20261210080000_worker_job_tenant_scope.sql`
- `db/migrations/20261210090000_inventory_batch_event_idempotency.sql`

Apply only after reviewing the migration preconditions and reconciling any existing rows that cause the checks to fail.

## Validation

- `gofmt` completed for the changed Go sources; no formatting diff remained.
- Go unit tests remain BLOCKED by module-proxy DNS/network failure (see eighteenth-pass report).
- No PostgreSQL test database was available. Batch locks, rollback, migration preconditions, duplicate replay, expiry, waste, adjustment and closing-count scenarios were not executed against a live database.

## Still open

This does not complete all finished-goods workflows. In particular, the append-only `InventoryMovement` ledger is not yet consistently written for all receipt/production/adjustment/waste/expiry/reversal/transfer paths; production expiry enumeration must handle every output batch; event reversal/transfer and other mutation routes need review; and Go/Nest parity must be verified. No claim is made that all finished-goods invariants are complete.

All other outstanding work in the eighteenth-pass report remains open. RLS remains inactive and release status remains **NOT RELEASE CERTIFIED**.
