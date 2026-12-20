// Referral expiry sweep (Phase 3, issue #8). A plain interval, per
// ARCHITECTURE_ESSENTIALS.md ("keep jobs simple until a real job exists —
// don't pre-install a queue"); move it onto a shared job runner if one is
// ever introduced. Started from src/server.ts only, so test suites that build
// the app never start a timer. The state change is one conditional UPDATE in
// the referrals module, so running more than one process is safe.
import { config } from '../config';
import { expireStaleReferrals, sendExpiryReminders } from '../modules/referrals/services';
import { logger } from '../logger';

export function startReferralExpiryJob(): () => void {
  let running = false;
  const run = () => {
    if (running) return;
    running = true;
    // Reminders before expiry: a referral must get its one chance at a
    // reminder while still pending, so this runs first in every cycle.
    void sendExpiryReminders()
      .then(({ reminded }) => {
        if (reminded > 0) {
          logger.info(`[jobs] referral expiry reminder: ${reminded} reminded`);
        }
      })
      .catch((err) => {
        logger.error(`[jobs] referral expiry reminder failed: ${err instanceof Error ? err.name : typeof err}`);
      })
      .then(() => expireStaleReferrals())
      .then(({ expired }) => {
        if (expired > 0) {
          // Count only — never ids or notes.
          logger.info(`[jobs] referral expiry: ${expired} expired`);
        }
      })
      .catch((err) => {
        logger.error(`[jobs] referral expiry failed: ${err instanceof Error ? err.name : typeof err}`);
      })
      .finally(() => {
        running = false;
      });
  };
  run(); // catch up immediately after a restart, then on the interval
  const timer = setInterval(run, config.referrals.expirySweepIntervalSeconds * 1000);
  timer.unref();
  return () => clearInterval(timer);
}
