# RestFlow — Twenty-fifth-pass internal review

Date: 2026-12-10

## Scope

Continued from the twenty-fourth-pass archive. This pass focused on org/team hierarchy write atomicity and the active-owner invariant. It does not certify the wider platform or complete the remaining tenant-access migration.

## Changes implemented

### 1. Shop lifecycle atomicity

- Shop creation and grants for active OWNER/ADMIN memberships now run in one transaction under a tenant-row lock.
- Shop updates lock and revalidate the tenant-owned shop, apply name/active changes in one update, and read the result with both `shop_id` and `tenant_id` predicates.
- Every update and final read remains tenant-qualified; a stale preflight cannot turn into an unscoped shop write/read.

### 2. Team membership atomicity

- Invite/upsert now serializes on the tenant row and revalidates the acting admin inside the transaction.
- Target membership owner-role checks, branch validation, membership upsert, and replacement of branch grants now share the same transaction.
- Membership role and active-state changes are combined into one update. The tenant row is locked before the active-owner count; actor and target memberships are revalidated while locked.
- Branch-grant replacement validates the actor, target membership, and active shops inside the transaction before deleting/reinserting grants.

### 3. Database-level last-owner protection

- Added `enforce_active_tenant_owner()` and `memberships_require_active_owner` trigger in both NestJS Prisma and Go SQL migration trees.
- The trigger locks the tenant row and rejects updates that would demote/deactivate the final active OWNER.
- Added a DB smoke-test assertion that the trigger exists.

## Validation performed

- TypeScript transpilation syntax check: 296 API/mobile `.ts` and `.tsx` source files, zero syntax diagnostics or transpiler crashes. This is not semantic type-checking.
- Prisma tenant-candidate regression guard: passed at 245 direct candidates (unchanged baseline).
- Offline queue policy check: passed, 8/8 enqueue callsites.
- Go formatting check: clean.
- ZIP integrity check: performed on the produced archive.

## Limitations and remaining internal work

- The org/team services still use direct Prisma queries through the application database connection. This pass hardens their transaction semantics but does **not** complete the intended narrow control-plane RPC cutover.
- 245 direct tenant Prisma candidates still require method-by-method classification and migration; 5 control-plane calls still require grant-by-grant review.
- The new trigger protects UPDATE-based owner demotion/deactivation. Direct DELETE of memberships and tenant deletion lifecycle need separate review; they are not silently treated as covered.
- No PostgreSQL service was available. The new migration was not applied, and owner-demotion concurrency/trigger behaviour was not executed against a live database.
- Full Go API transaction adoption, subscription invoicing/allocation/refunds/reversals/dunning/provider sync, inventory ledger completeness, Go/Nest parity, offline conflict-resolution UI/device-bound auth, reporting/SaaS admin, and PostgreSQL integration/security/concurrency tests remain open.
- Live Stripe/M-Pesa, mobile-device, deployment, and external provider verification remain external checks.

## Release status

**NOT RELEASE CERTIFIED.** This pass closes specific org/team atomicity gaps, but does not complete the full internal backlog or establish production safety.
