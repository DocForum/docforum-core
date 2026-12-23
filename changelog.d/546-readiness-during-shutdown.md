Phase 9: readiness reports `draining` while the server shuts down
([issue #546](https://github.com/DocForum/docforum-core/issues/546)).
`GET /health/ready` now answers 503 with `status: 'not_ready'` and
`checks.shutdown: 'draining'` after SIGTERM/SIGINT, bypassing the readiness
cache; liveness stays 200 until exit. `SHUTDOWN_READINESS_GRACE_MS` (default
0) delays `server.close()` so a load balancer can observe the flip. No schema
or endpoint additions.
