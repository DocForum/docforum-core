[Phase 9] Startup now logs a redacted summary of the effective
configuration ([issue #540](https://github.com/DocForum/docforum-core/issues/540)).
`backend/src/config/config-summary.ts` walks `config` and prints a value
only when its dot path is in an explicit allowlist (job intervals, feature
switches like `EMAIL_ENABLED`/`SMS_ENABLED`, storage driver, payments
network, CORS origins, rate-limit budgets, and the like); everything else —
including every JWT/signer/provider/webhook secret and the database URL —
is reported as `"set"`/`"unset"` only, so a newly added secret is hidden by
default instead of printed until someone remembers to blacklist it.
`src/server.ts` logs it once at startup. New unit test
(`backend/tests/unit/config-summary.test.ts`) asserts no JWT secret,
field-encryption key, provider token, signer key, webhook secret,
secret-bearing URL or the database URL ever appears in the output.
