// Read-notification retention (Phase 6, issue #449). How long a notification
// is kept after it was read before src/jobs/notification-prune.ts deletes it,
// and the batch bounds for that job.
//
// Unread notifications are kept however old they are: an unread row can be an
// abnormal lab result nobody has opened, so there is deliberately no second
// window for them.
const retentionDays = Number(process.env.NOTIFICATION_RETENTION_DAYS ?? 180);
const batchSize = Number(process.env.NOTIFICATION_PRUNE_BATCH_SIZE ?? 500);
const maxBatchesPerRun = Number(process.env.NOTIFICATION_PRUNE_MAX_BATCHES_PER_RUN ?? 20);
const intervalSeconds = Number(process.env.NOTIFICATION_PRUNE_INTERVAL_SECONDS ?? 3600);

// A typo such as `NOTIFICATION_RETENTION_DAYS=0` falls back to the default
// instead of deleting every read notification.
function positiveInt(value: number, fallback: number): number {
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

export const notificationRetention = {
  days: positiveInt(retentionDays, 180),
  batchSize: positiveInt(batchSize, 500),
  maxBatchesPerRun: positiveInt(maxBatchesPerRun, 20),
  intervalSeconds: positiveInt(intervalSeconds, 3600),
} as const;
