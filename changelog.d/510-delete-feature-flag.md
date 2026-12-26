Let admins delete a retired feature flag
([issue #510](https://github.com/DocForum/docforum-core/issues/510)).
`DELETE /admin/feature-flags/:key` removes the row and records
`feature_flag.deleted` in the same transaction, answers `404 FLAG_NOT_FOUND`
for an unknown key and `409 FLAG_IN_USE` for keys still referenced in code
(`KNOWN_FEATURE_FLAG_KEYS`, currently `payments.wallet_funding`), invalidates
the local cache, and publishes a cache-invalidation NOTIFY. No schema change.
