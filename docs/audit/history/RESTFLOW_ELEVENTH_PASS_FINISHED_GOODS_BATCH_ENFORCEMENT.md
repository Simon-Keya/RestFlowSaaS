# RestFlow eleventh-pass engineering update — finished-goods physical batches

## Implemented in this pass

- Added the `FinishedGoodBatch` Prisma model, including a shop/item/batch uniqueness constraint, non-negative quantity constraints in SQL, unit cost, expiry, and a FEFO-oriented index.
- Added migration `20261208150000_finished_goods_batches`.
- Updated the durable NestJS event transaction so a `finished_good_added` event creates or increases the corresponding physical finished-goods lot in the same transaction.
- Updated the durable NestJS event transaction so a `finished_good_adjusted` event locks the selected physical lot with `SELECT ... FOR UPDATE`, rejects missing lots and insufficient quantity, and applies the signed quantity change atomically with the event.
- Retained event idempotency as the first transaction check, so replay does not apply a second physical stock mutation.
- Added a dormant shop-scoped policy definition for the new table. No RLS activation statement was added.

## Verification performed

- TypeScript syntax transpilation passed for `event-store.service.ts` using the globally available TypeScript compiler API.
- Source inspection confirms the event and physical batch mutation occur inside the same Prisma transaction.
- Migration and Prisma schema were reviewed textually.

## Not yet verified

- Prisma schema validation/client generation was not run because the project dependencies are not installed in this environment.
- PostgreSQL migration application and concurrent adjustment tests were not run because no test database is available.
- The Go finished-goods implementation has not yet been migrated to this new NestJS batch model/contract.
- Existing historic finished-goods events have not been backfilled into physical lots. A safe, idempotent backfill requires a representative production database and reconciliation policy before it can be certified.
- This work does not complete all tenant transaction candidates, callback isolation, billing lifecycle, parity, offline sync, or reporting requirements.

## Release status

NOT RELEASE CERTIFIED. RLS remains dormant. The physical batch enforcement is implemented in the NestJS event-write path but requires database integration, concurrency, historical reconciliation, and Go parity verification before release.
