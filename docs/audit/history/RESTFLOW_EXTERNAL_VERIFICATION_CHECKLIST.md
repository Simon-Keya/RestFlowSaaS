# RestFlow — External Verification Checklist

Only checks that need infrastructure, credentials, or devices outside this package.

## 1. Disposable Postgres: migrate + RLS isolation

**Why external:** No local Postgres in the completion environment.

**Steps:**

1. Provision empty Postgres 15+.
2. Run Prisma migrations in order including `20261208120000_*` and `20261208130000_*`, `20261208140000_*`.
3. Create app role that is **not** table owner; grant DML only.
4. In a transaction, `set_config` for tenant A / shop `1`; `SELECT count(*) FROM "InventoryProjection"`.
5. Change `app.shop_id` to a foreign shop; expect **0** rows under FORCE RLS.
6. Confirm missing `app.shop_id` yields **0** rows (fail closed).

**Evidence:** SQL session transcript.

## 2. Go toolchain CI

**Why external:** Module/toolchain requires Go ≥1.25; proxy 502 locally.

**Steps:** GitHub Actions `go-ci.yml` on a runner with network; `go test ./...`, `go build ./cmd/api`.

## 3. Nest + Web build

**Why external:** Dependencies not installed here.

**Steps:** `npm install && npm run build` in `apps/api` and `apps/web`.

## 4. Stripe portal

**Why external:** Live secret key and Customer objects.

**Steps:** Set `STRIPE_SECRET_KEY`, link `stripe_customer_id`, implement `billingPortal.sessions.create`, open portal.

## 5. M-Pesa / payment webhooks

**Why external:** Provider credentials and public callback URL.

## 6. Render (or host) deploy

**Why external:** Cloud account.

**Steps:** Follow `RESTFLOW_FIRST_DEPLOYMENT_RUNBOOK.md`; smoke login, `/me/context`, inventory, POS.

## 7. Real-device offline POS

**Why external:** Physical device / Expo build.

## 8. Load / concurrency on representative infra

**Why external:** Staging scale environment.
