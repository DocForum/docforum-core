---
file: ROADMAP.md
section: Phase 6 — Notifications
---
- [x] Read-notification retention: a batched, configurable prune (`src/jobs/notification-prune.ts`) deletes notifications read more than `NOTIFICATION_RETENTION_DAYS` ago (default 180) together with their `NotificationDelivery` rows. Unread notifications are kept however old they are. Tracked as [issue #449](https://github.com/DocForum/docforum-core/issues/449).
