# Offline queue policy review — 2026-12-10

## Implemented controls

- Offline enqueue is restricted to an exact `(module, POST, endpoint)` allowlist. `payment` and `menu` have no offline-write routes enabled.
- Every newly queued action must carry a non-empty stable idempotency key.
- Replay validates persisted records again; same-origin path validation alone is not treated as sufficient authorization.
- A generic HTTP 409 is not treated as successful replay. Only an explicit server idempotency-replay marker can acknowledge a 409 as already processed.
- Conflict classification now returns `merge` for 409 and other non-retryable 4xx responses rather than silently discarding the business action. Bounded retry exhaustion moves it to dead-letter recovery.
- Dead-letter persistence happens before removal from the active queue. A crash can temporarily leave a duplicate copy, but cannot lose the only persisted copy between the two writes.
- Idempotency fingerprints are namespaced by module and endpoint to avoid collapsing unrelated operations that accidentally reuse the same key.

## Route defect corrected

The waste store previously queued `/waste`, while the NestJS controller exposes `POST /waste/record`. The queue now uses `/waste/record`, which is also registered by the Go router.

## Static contract check

Run `npm run check:offline-policy` from `apps/mobile`. The AST-based check inspects all current `addAction` callsites, resolves the POS endpoint constant, verifies module/method/path against the queue allowlist, and confirms a matching NestJS `@Post` route exists.

Current result: **8 enqueue callsites pass**.

This check does not replace runtime offline tests on physical devices or API integration tests.
