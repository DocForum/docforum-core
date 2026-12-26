---
file: docs/api/README.md
after: "| `GET /notifications` | any authenticated user | `unread=true|false`, `limit` (1–100, default 50), `cursor` | Newest first, keyset-paginated by `(createdAt, id)`. Returns `{ items, nextCursor }`; malformed cursors return `400 INVALID_CURSOR`. |"
---
| `GET /notifications` | any authenticated user | adds `type` (one `NotificationType` key or a comma-separated list, optional) | Issue #548: filters to the given type(s), applied DB-side alongside `unread`. An unknown type value is `400`. A cursor from one filter is only valid when paging under that same filter — paging with a different `type` than the page that produced the cursor is undefined (it may skip or repeat rows). |
