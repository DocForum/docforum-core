// Background job wiring (issue #452).
//
// Started once from src/server.ts, never from src/app.ts, so test suites that
// build the app stay timer-free. Every job is started exactly once and its
// stop function is kept so shutdown can stop all of them before the HTTP
// server closes and Prisma disconnects.
import { startAccountPurgeJob } from './account-purge';
import { startAuthTokenPruneJob } from './auth-token-prune';
import { startConsultationSignOffJob } from './consultation-sign-off';
import { startEscrowEventPoller } from './escrow-events';
import { startFollowUpExpiryJob } from './follow-up-expiry';
import { startLabOrderExpiryJob } from './lab-order-expiry';
import { startLabResultEscalationJobs } from './lab-result-escalation';
import { startOrderExpiryJob } from './order-expiry';
import { startOutboxEventJobs } from './outbox-events';
import { startPatientExportJobs } from './patient-exports';
import { startPaymentIntentJobs } from './payment-intents';
import { startReferralExpiryJob } from './referral-expiry';
import { startRetentionPruneJob } from './retention-prunes';
import { startNotificationPruneJob } from './notification-prune';
import { startNotificationFanout } from '../modules/notifications/services';
import { startFlagCacheInvalidation } from '../modules/flags/services';

export type BackgroundJobStop = () => void | Promise<void>;

/**
 * Starts every background job once and returns one `stopAll()` that calls
 * every stop function. `stopAll()` calls all of them even if one rejects.
 */
export function startBackgroundJobs(): BackgroundJobStop {
  const stops: BackgroundJobStop[] = [
    // Patient data export worker + expiry cleanup (Phase 8, issue #40).
    startPatientExportJobs(),
    startEscrowEventPoller(),
    startOutboxEventJobs(),
    // Abnormal lab result escalation (Phase 4, issue #72).
    startLabResultEscalationJobs(),
    // Deleted-account tombstone purge (Phase 8, issue #41, docs/adr/0010).
    startAccountPurgeJob(),
    // Prepared-transaction expiry (Phase 5.5, issue #80).
    startPaymentIntentJobs(),
    // Referral expiry (Phase 3, issue #8).
    startReferralExpiryJob(),
    // Unconfirmed order expiry job.
    startOrderExpiryJob(),
    // Follow-up requests unbooked past their window (Phase 2, issue #63).
    startFollowUpExpiryJob(),
    // Notes unsigned after the grace period (Phase 2, issue #64).
    startConsultationSignOffJob(),
    // Expired/consumed auth tokens, revoked sessions and stale SEP-10
    // challenges (Phase 8, issue #276).
    startAuthTokenPruneJob(),
    // Retention prunes and lab-order expiry sweep (issue #453).
    startRetentionPruneJob(),
    startLabOrderExpiryJob(),
    // Read-notification prune (Phase 6, issue #449).
    startNotificationPruneJob(),
    // Cross-instance notification fan-out (Phase 6, issue #330).
    startNotificationFanout(),
    // Cross-instance feature-flag cache invalidation (Phase 8, issue #511).
    startFlagCacheInvalidation(),
  ];

  return async () => {
    const results = await Promise.allSettled(stops.map((stop) => Promise.resolve().then(stop)));
    const failed = results.find((result) => result.status === 'rejected');
    if (failed?.status === 'rejected') throw failed.reason;
  };
}
