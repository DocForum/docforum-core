Phase 6: tell open SSE notification streams to reconnect before shutdown ([issue #545](https://github.com/DocForum/docforum-core/issues/545)).
`NotificationHub.closeAllForShutdown()` sends a final `event: reconnect`
frame (`data: { reason: "server-shutdown" }`) with a small random `retry:`
per stream, ends each response and clears its heartbeat/expiry timers.
`shutdown()` in `backend/src/server.ts` calls it before `server.close()`.
Integration coverage was added to `backend/tests/integration/notification-stream.test.mts`;
a `docs.d/` fragment documents the event next to `token-expired`.
