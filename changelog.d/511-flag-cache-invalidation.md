Invalidate feature-flag caches across backend instances
([issue #511](https://github.com/DocForum/docforum-core/issues/511)).
Flag create, update and delete transactions publish a Postgres `NOTIFY` on
the `docforum_feature_flags` channel, so it is delivered only on commit; each
instance's dedicated `LISTEN` connection drops its in-memory cache on receipt
and invalidates once after a reconnect to catch changes missed while
disconnected. `FEATURE_FLAG_CACHE_TTL_SECONDS` remains the fallback TTL, and
`NOTIFICATION_FANOUT_DRIVER=local` opens no listener. The flags module owns
this small listener instead of importing notifications internals; only the
generic listener connection helper in `db/prisma-client.ts` is shared. No
schema change.
