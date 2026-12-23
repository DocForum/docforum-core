---
file: ROADMAP.md
section: Phase 8 — Hardening (safety, audit, security)
---
- [x] Admin overview section for outbox backlog and dead letters ([issue #505](https://github.com/DocForum/docforum-core/issues/505)): adds `getOutboxBacklogStats` (one aggregate query over the outbox queue) and registers the `outbox-backlog` section with a drill-down to `/admin/outbox/dead-letters`; the pending-age threshold is `OUTBOX_PENDING_BACKLOG_MINUTES` (default 10).
- [x] Regenerate two-factor recovery codes ([issue #508](https://github.com/DocForum/docforum-core/issues/508)): `POST /auth/2fa/recovery-codes` requires a current TOTP code (recovery codes are refused), respects the replay guard, replaces all codes in one transaction, and records a `user.two_factor_recovery_codes_regenerated` audit event without code material.
- [x] Publish the password policy for clients ([issue #509](https://github.com/DocForum/docforum-core/issues/509)): unauthenticated `GET /auth/password-policy` returns `{ minLength, maxBytes, rejectsCommonPasswords: true }` from the validator's constants with `Cache-Control: public, max-age=300`; the common-password list is never returned.
- [x] Weekly and monthly buckets in the success metrics ([issue #513](https://github.com/DocForum/docforum-core/issues/513)): optional `bucket=week|month` on `GET /admin/metrics` returns UTC-calendar buckets (weeks start Monday) alongside the overall aggregate, with independent small-cell suppression, `partial` edge markers, and one grouped `date_trunc` query.
