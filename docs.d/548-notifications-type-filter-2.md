---
file: docs/api/README.md
after: "| `GET /notifications/unread-count` | any authenticated user | — | Returns `{ count }`. |"
---
| `GET /notifications/unread-count` | any authenticated user | adds `type` (one `NotificationType` key or a comma-separated list, optional) | Issue #548: counts only the given type(s) as unread. Omitted = unfiltered (unchanged behaviour). An unknown type value is `400`. |
