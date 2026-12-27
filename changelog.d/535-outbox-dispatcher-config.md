Phase 6: configurable outbox dispatcher settings
([issue #535](https://github.com/DocForum/docforum-core/issues/535)).
`src/jobs/outbox-events.ts`'s batch size, max attempts, lease duration, retry
backoff bounds and poll interval now come from `OUTBOX_BATCH_SIZE`,
`OUTBOX_MAX_ATTEMPTS`, `OUTBOX_LEASE_MS`, `OUTBOX_RETRY_BASE_MS`,
`OUTBOX_RETRY_MAX_MS` and `OUTBOX_WORKER_INTERVAL_MS`
(`src/config/sections/outbox.ts`), defaulting to the previous hard-coded
values. An invalid value (non-positive-integer, or a retry base above the
retry max) fails the process at startup instead of silently falling back.
The dispatcher now also runs one tick at startup, like the other sweeps,
instead of waiting for the first interval. Changing `OUTBOX_MAX_ATTEMPTS`
cannot resurrect rows already marked `dead`: the claim query only selects
`pending`/stale-`processing` rows, never `dead` ones, regardless of the
configured limit.
