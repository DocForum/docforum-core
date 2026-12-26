Phase 8: admin overview sections for payment intents stuck in intermediate
states ([issue #504](https://github.com/DocForum/docforum-core/issues/504)).
Added single-aggregate `stuckFundingQueueCounts` (sharing
`ESCROW_FUNDING_STALE_AFTER_SECONDS` with `reportStuckFundingClaims`) and
`expiredPreparedQueueCounts` (`awaiting_signature` past `preparedExpiresAt`)
to `payments/services`, registered `payments-stuck-funding` and
`payments-stuck-awaiting-signature` in `backend/src/admin-overview-sections.ts`
with drill-down paths to `/payments/intents?status=...`, and added integration
tests in `backend/tests/integration/admin-overview-and-metrics.test.mts`.
