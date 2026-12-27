---
file: docs/api/README.md
section: Notifications (`/notifications`) — `backend/src/modules/notifications`
---

| Behaviour | Notes |
|---|---|
| `GET /notifications/stream` with `Last-Event-ID` | Issue #448. When the header is the id of one of the caller's own notifications, missed notifications created after it are sent oldest first before live events (up to 100; more sends one `resync` event instead). Unknown or foreign ids are ignored. Frames carry ids and types only. |
