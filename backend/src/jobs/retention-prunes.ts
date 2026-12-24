// Retention prunes (issue #453): login-throttle buckets, access-log rows
// and idempotency keys. Previously an inline setInterval in src/server.ts
// tied to LOGIN_THROTTLE_PRUNE_INTERVAL_SECONDS, with failures swallowed.
// A plain interval, per ARCHITECTURE_ESSENTIALS.md ("keep jobs simple
// until a real job exists — don't pre-install a queue"). Started from
// src/server.ts only, so test suites that build the app never start a timer.
import { config } from '../config';
import { logger } from '../logger';
import { pruneLoginAttempts } from '../modules/auth/services';
import { pruneOldAccessLogs } from '../modules/audit/services';
import { pruneIdempotencyKeys } from '../middleware/idempotency';

interface Pruner {
  /** Log label only — never row contents. */
  name: string;
  run: () => Promise<number>;
}

const PRUNERS: Pruner[] = [
  { name: 'stale login-throttle', run: pruneLoginAttempts },
  { name: 'expired access-log', run: pruneOldAccessLogs },
  { name: 'expired idempotency-key', run: pruneIdempotencyKeys },
];

/**
 * Runs one prune sweep. Exported for tests and manual invocation.
 * Each pruner is isolated: one failing does not stop the others, and
 * failures are logged by error type only (never the message, which can
 * echo the data being handled). Returns per-pruner counts.
 */
export async function runRetentionPrunes(
  pruners: Pruner[] = PRUNERS,
): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const pruner of pruners) {
    try {
      const removed = await pruner.run();
      counts[pruner.name] = removed;
      if (removed > 0) {
        logger.info(`[jobs] pruned ${removed} ${pruner.name} row(s)`);
      }
    } catch (err) {
      counts[pruner.name] = 0;
      logger.error(
        `[jobs] ${pruner.name} prune failed: ${err instanceof Error ? err.name : typeof err}`,
      );
    }
  }
  return counts;
}

export function startRetentionPruneJob(): () => void {
  let running = false;
  const run = () => {
    if (running) return;
    running = true;
    void runRetentionPrunes().finally(() => {
      running = false;
    });
  };
  const timer = setInterval(run, config.jobs.retentionPruneIntervalSeconds * 1000);
  timer.unref();
  return () => clearInterval(timer);
}
