Phase 8: admin overview gains an `outbox-backlog` section for dead letters and
pending events older than `OUTBOX_PENDING_BACKLOG_MINUTES` (default 10)
([issue #505](https://github.com/DocForum/docforum-core/issues/505)).
`getOutboxBacklogStats` in `backend/src/events/index.ts` runs one aggregate
query over the existing outbox index and returns counts and the oldest age
only — never payloads or `lastError`. The section drills down to
`/admin/outbox/dead-letters`, and the threshold lives in
`config.outbox.pendingBacklogMinutes`.
