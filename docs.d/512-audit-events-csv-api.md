---
file: docs/api/README.md
after: "| `GET /admin/audit-events` | admin |"
---
| `GET /admin/audit-events.csv` | admin | Issue #512. Streamed `text/csv; charset=utf-8` export (`Content-Disposition: attachment; filename="audit-events-<YYYY-MM-DD>.csv"`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`). Same filters as `GET /admin/audit-events` (`entityType`, `entityId` requiring `entityType`, `actorUserId`), with **required** `from`/`to` ISO-8601 bounds and a maximum span of 92 days; `cursor`, `limit` and unknown parameters are `400`. Columns: `occurredAt,entityType,entityId,action,fromState,toState,actorUserId,actorRole,requestId` (newest first via keyset pages; `metadata` omitted; every cell uses formula-injection-safe CSV quoting). Each successful export records an `AuditEvent` (`entityType: 'AuditEvent'`, `action: 'audit.exported'`). |
