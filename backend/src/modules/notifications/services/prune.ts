// Read-notification retention (Phase 6, issue #449). Called by
// src/jobs/notification-prune.ts, which loops the batches.
import { config } from '../../../config';
import * as notificationsRepo from '../repositories';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface NotificationPruneOptions {
  /** Clock override for tests; defaults to now. */
  now?: Date;
  /** Rows per statement; defaults to NOTIFICATION_PRUNE_BATCH_SIZE. */
  batchSize?: number;
}

/** Deletes one batch of notifications read more than
 * NOTIFICATION_RETENTION_DAYS ago, oldest read first, and returns how many
 * went. Unread notifications never match, whatever their age. */
export function pruneReadNotifications(options: NotificationPruneOptions = {}): Promise<number> {
  const now = options.now ?? new Date();
  return notificationsRepo.pruneReadNotifications({
    cutoff: new Date(now.getTime() - config.notificationRetention.days * DAY_MS),
    batchSize: options.batchSize ?? config.notificationRetention.batchSize,
  });
}
