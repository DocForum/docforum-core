---
file: ROADMAP.md
section: Phase 9 — Deploy & CI
---
- [x] **Log a redacted summary of the effective configuration at startup.** Tracked as [issue #540](https://github.com/DocForum/docforum-core/issues/540) — **Done**. `backend/src/config/config-summary.ts` builds an allowlist-driven summary of `config` (non-secret values as-is; a new/unlisted field — including every secret — defaults to `"set"`/`"unset"`, never a denylist that would print a new secret until someone remembered to blacklist it); `src/server.ts` logs it once at startup as `logger.info({ config: ... }, 'backend startup starting')`. A unit test asserts no JWT secret, field-encryption key, provider token, signer key, webhook secret, secret-bearing URL or the database URL ever appears in the output.
