---
file: docs/api/README.md
after: "Evaluation: off if `enabled` is false; on if the user id is in `allowUserIds`; off if `allowRoles` is non-empty and excludes the user's role; otherwise on when the user's sticky hash bucket is below `rolloutPercent`. Flags are cached in memory (`FEATURE_FLAG_CACHE_TTL_SECONDS`, default 15); a change is visible at once in the process that handled it."
---
With multiple instances, flag changes are also published over Postgres
`NOTIFY` on the `docforum_feature_flags` channel after the transaction commits;
every instance listens on a dedicated connection and drops its in-memory cache
on receipt. The cache TTL remains the fallback if a notification is missed,
and a reconnect invalidates once to catch changes committed while the listener
was disconnected. With `NOTIFICATION_FANOUT_DRIVER=local`, no listener
connection is opened and only the handling process's cache is cleared.
