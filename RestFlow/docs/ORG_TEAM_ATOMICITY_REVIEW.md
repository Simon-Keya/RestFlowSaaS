# Org/team hierarchy atomicity review — 2026-12-10

## Changes in this pass

- Shop creation and administrator branch grants now commit in one Prisma transaction, serialized on the tenant row.
- Shop update statements and the final read include both shop ID and tenant ID, preventing a stale preflight from turning into an unscoped write/read.
- Membership role and active-state changes are now a single update inside a transaction. The tenant row is locked before the last-owner count, and the actor/target membership are revalidated under the lock.
- Branch-grant replacement now performs actor/target checks, active-shop validation, deletion and insertion in one transaction under the tenant lock.
- A database trigger prevents demoting/deactivating the last active OWNER, including writers that do not use this service method.

## Control-plane cutover status (29th pass)

The org/team service methods have since been migrated to narrowly granted SECURITY DEFINER control-plane RPCs. `OrgService` and `TeamService` no longer issue direct Prisma calls. The RPCs revalidate the actor inside the database function, serialize mutations on the tenant row, and scope shop/member/branch operations to the supplied tenant. A subsequent visibility hardening migration ensures non-OWNER/ADMIN members can list only shops present in their `membership_shops` grants.

The broader tenant Prisma inventory remains open: 213 direct tenant candidates and 15 control-plane review grants. The last-active-OWNER DELETE trigger and owner update guard are not a substitute for a complete tenant deletion/owner-transfer lifecycle policy.

## Validation

Static TypeScript syntax validation and Prisma-scope regression checks are recorded in the pass report. PostgreSQL execution, concurrent owner-demotion/deletion tests, migration replay, branch-visibility integration tests, and end-to-end org/team tests require a live PostgreSQL environment and were not represented as passed here.
