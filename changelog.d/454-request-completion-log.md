Phase 9: one structured log line per completed HTTP request
([issue #454](https://github.com/DocForum/docforum-core/issues/454)).
The line carries method, route template, status, duration and user role
on the request child logger, never the raw path or query string. Health
probes are skipped, requests slower than `LOG_SLOW_REQUEST_MS` log at
warn, and the SSE stream logs its real duration on close without being
treated as slow. No schema or endpoint changes.
