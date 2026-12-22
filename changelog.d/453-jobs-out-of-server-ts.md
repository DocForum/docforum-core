Phase 9: moved the inline prune and lab-order-expiry timers out of
`backend/src/server.ts` into `src/jobs/retention-prunes.ts` and a scheduler
in `src/jobs/lab-order-expiry.ts`
([issue #453](https://github.com/DocForum/docforum-core/issues/453)).
New settings `RETENTION_PRUNE_INTERVAL_SECONDS` and
`LAB_ORDER_EXPIRY_SWEEP_INTERVAL_SECONDS` default to the previous hourly
behaviour; `LOGIN_THROTTLE_PRUNE_INTERVAL_SECONDS` still works as a fallback
for the retention-prune interval for one release. Lab-order expiry now also
runs once at startup, and prune/expiry failures log the error type only
instead of being swallowed. No schema or endpoint changes.
