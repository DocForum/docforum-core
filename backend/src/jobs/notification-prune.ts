// Read-notification retention (Phase 6, issue #449). A plain interval, per
// ARCHITECTURE_ESSENTIALS.md ("keep jobs simple until a real job exists —
// don't pre-install a queue"). Started from src/server.ts only, so test
// suites that build the app never start a timer.
//
// Each statement deletes at most `NOTIFICATION_PRUNE_BATCH_SIZE` rows, looped
// up to `NOTIFICATION_PRUNE_MAX_BATCHES_PER_RUN` times per tick, so a backlog
// drains over several ticks without one long lock.
import { config } from '../config';
import { pruneReadNotifications } from '../modules/notifications/services';
import { logger } from '../logger';

/** Runs one full sweep and returns how many notifications it deleted.
 * Exported for tests and manual invocation. */
export async function runNotificationPrune(now: Date = new Date()): Promise<number> {
  const { batchSize, maxBatchesPerRun } = config.notificationRetention;
  let deleted = 0;
  for (let batch = 0; batch < maxBatchesPerRun; batch += 1) {
    const removed = await pruneReadNotifications({ now, batchSize });
    deleted += removed;
    // A short batch means the backlog is drained (or was already).
    if (removed < batchSize) break;
  }
  return deleted;
}

export function startNotificationPruneJob(): () => void {
  let running = false;
  const run = () => {
    if (running) return;
    running = true;
    void runNotificationPrune()
      .then((deleted) => {
        if (deleted > 0) {
          // Count only — never ids, users or payloads.
          logger.info(`[jobs] notification prune: removed ${deleted} read notification(s)`);
        }
      })
      .catch((err) => {
        logger.error(`[jobs] notification prune failed: ${err instanceof Error ? err.name : typeof err}`);
      })
      .finally(() => {
        running = false;
      });
  };
  run(); // catch up immediately after a restart, then on the interval
  const timer = setInterval(run, config.notificationRetention.intervalSeconds * 1000);
  timer.unref();
  return () => clearInterval(timer);
}
