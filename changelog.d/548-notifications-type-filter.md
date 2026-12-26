Filter the notification inbox by type
([issue #548](https://github.com/DocForum/docforum-core/issues/548)).
`GET /notifications` and `GET /notifications/unread-count` accept an
optional `type` query parameter — one value or a comma-separated list —
applied as a Prisma `in` filter on both the list and the unread-count
query; an unknown type returns `400`. A keyset cursor is only valid under
the same `type` filter it was issued under. A query-budget test asserts
the filtered list stays at a constant query count from 1 to 50 matching
rows. No schema change.
