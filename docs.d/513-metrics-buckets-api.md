---
file: docs/api/README.md
section: Admin success metrics (/admin/metrics) — backend/src/modules/metrics
---
`GET /admin/metrics?from=<RFC3339>&to=<RFC3339>&bucket=week|month` adds a `bucketing` object (`unit`, `timeZone: "UTC"`, and for weeks `weekStartsOn: "monday"`) and a `buckets` array of `{ start, end, partial, metrics }` alongside the overall `metrics`. Each bucket applies the same five-record small-cell suppression independently. `partial` marks a first or last bucket cut by `from` or `to`. See [`success-metrics.md`](../success-metrics.md) for details.
