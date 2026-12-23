Phase 6: read notifications are deleted on a retention window
([issue #449](https://github.com/DocForum/docforum-core/issues/449)). A new
interval job, `src/jobs/notification-prune.ts`, deletes `Notification` rows
read more than `NOTIFICATION_RETENTION_DAYS` ago (default 180) in batches of
`NOTIFICATION_PRUNE_BATCH_SIZE`, up to
`NOTIFICATION_PRUNE_MAX_BATCHES_PER_RUN` per tick, and their
`NotificationDelivery` rows go with them through the existing cascade. Unread
notifications are never deleted, whatever their age. Migration
`20261221215051_449_notification_prune_indexes` adds indexes on
`Notification.readAt` and `NotificationDelivery.notificationId`; no columns
changed.
