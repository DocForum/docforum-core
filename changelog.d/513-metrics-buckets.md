Phase 8: `GET /admin/metrics` accepts an optional `bucket=week|month` query
parameter ([issue #513](https://github.com/DocForum/docforum-core/issues/513)).
When present, the response adds a `bucketing` descriptor (UTC, weeks start
Monday) and a `buckets` array of `{ start, end, partial, metrics }` alongside
the overall `metrics`. Each bucket gets independent five-record small-cell
suppression, and empty buckets are included as suppressed. One grouped
`date_trunc` query produces all bucket rows; the 366-day range cap and the
RLS transaction wrapper stay. `docs/success-metrics.md` documents the shape.
