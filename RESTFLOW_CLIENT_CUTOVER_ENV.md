# RestFlow — First Deployment Environment Configuration

This file replaces the previous staging cutover examples. RestFlow has not been deployed; configure the first environment from scratch.

## Web application

```bash
NEXT_PUBLIC_API_URL=https://YOUR-API.example.com
NEXT_PUBLIC_WS_URL=wss://YOUR-API.example.com
NEXT_PUBLIC_APP_ENV=production
```

If the frontend still routes POS to a separate Go host during the initial architecture transition, set the POS API URL explicitly and test all non-POS routes separately:

```bash
NEXT_PUBLIC_POS_API_URL=https://YOUR-GO-API.example.com
NEXT_PUBLIC_USE_GO_POS=true
```

Do not enable a partial cutover unless the corresponding Go endpoints and client contracts have passed parity tests.

## Mobile application

```bash
EXPO_PUBLIC_API_URL=https://YOUR-API.example.com
EXPO_PUBLIC_POS_API_URL=https://YOUR-GO-API.example.com
EXPO_PUBLIC_USE_GO_POS=true
```

Use the same intended API architecture as the web application. Do not ship mobile builds until authentication, tenant selection, offline replay, and API parity are verified.

## Go API

```bash
DATABASE_URL=postgresql://<user>:<password>@<host>:5432/<database>
JWT_SECRET=<strong-shared-secret>
PORT=8080
CORS_ORIGIN=https://YOUR-WEB.example.com,https://YOUR-MOBILE-WEB.example.com
```

`TENANT_STRICT` is no longer a configuration switch. Tenant membership enforcement is always enabled. The API refuses authenticated operational requests until the Phase 1A hierarchy is fully installed and the user has an active membership grant for the selected shop.

## Shop selection

- NestJS validates shop hints against the authenticated user's active `memberships` and `membership_shops` grants.
- Go accepts `X-Shop-ID` for selecting a different branch; the server validates it against the authenticated user's active membership.
- Never use a client-provided shop ID as authorization by itself.
- Never use a default shop ID of `1` for new tenant-owned records.

## First-deployment verification

Follow `RESTFLOW_FIRST_DEPLOYMENT_RUNBOOK.md`. Do not use the previous staged cutover assumptions or claim any live provider integration until it has been tested against its provider sandbox.
