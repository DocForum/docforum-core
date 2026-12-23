---
file: ARCHITECTURE.md
section: 4.8 Notifications
---
Retention (issue #449): `src/jobs/notification-prune.ts` deletes notifications
read more than `NOTIFICATION_RETENTION_DAYS` ago (default 180, counted from
`read_at`) in bounded batches. Unread notifications are kept however old they
are, because one can be an abnormal lab result nobody has opened.
`NotificationDelivery` rows are removed with their notification by the
`ON DELETE CASCADE` foreign key. Two indexes support the job:
`Notification(read_at)` to find the oldest read rows, and
`NotificationDelivery(notification_id)` so the cascade does not scan the whole
delivery table for every notification it deletes.
