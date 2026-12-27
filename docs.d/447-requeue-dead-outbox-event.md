---
file: docs/api/README.md
after: "| `GET /admin/outbox/dead-letters` | admin |"
---
| `POST /admin/outbox/dead-letters/:id/requeue` | admin | — | Moves one `dead` event back to `pending` with `attempts` reset, `availableAt` set to now and `deadLetteredAt` cleared. Writes an `outbox_event.requeued` audit event in the same transaction. Returns 404 for an unknown id and 409 when the row is not dead. Event payloads are never exposed. |
