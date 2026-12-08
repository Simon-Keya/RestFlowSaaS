# SaaS UI decision register

| ID | Decision | Choice |
|----|----------|--------|
| D1 | New shop `legacy_shop_id` | **Per-tenant sequential** numeric strings (`max+1`) |
| D2 | Billing unit | **Per tenant** (v1) |
| D3 | Lapsed subscription ops | **read_only_or_blocked** — status ≠ ACTIVE; Go should reject writes when status check enabled |
| D4 | Org APIs host | **Nest** |
| D5 | Invite non-existing users | **Deferred** — user must exist in User table; magic-link invite is follow-up |
| D6 | Stripe portal | **Sandbox stub** until `stripe_customer_id` on tenant + Billing products |
