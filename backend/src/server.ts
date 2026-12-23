import { createApp } from './app';
import { config } from './config';
import { logger } from './logger';
import { buildConfigSummary } from './config/config-summary';
import { startPatientExportJobs } from './jobs/patient-exports';
import { startEscrowEventPoller } from './jobs/escrow-events';
import { validatePlatformSigners } from './modules/payments/services/platform-signers';
import { startOutboxEventJobs } from './jobs/outbox-events';
import { startLabResultEscalationJobs } from './jobs/lab-result-escalation';
import { validateSep10Config, validateWalletLinkConfig, verifyPaymentsNetwork } from './modules/payments/services';
import { startAccountPurgeJob } from './jobs/account-purge';
import { startPaymentIntentJobs } from './jobs/payment-intents';
import { startReferralExpiryJob } from './jobs/referral-expiry';
import { startOrderExpiryJob } from './jobs/order-expiry';
import { startFollowUpExpiryJob } from './jobs/follow-up-expiry';
import { startConsultationSignOffJob } from './jobs/consultation-sign-off';
import { startAuthTokenPruneJob } from './jobs/auth-token-prune';
import { startLabOrderExpiryJob } from './jobs/lab-order-expiry';
import { startRetentionPruneJob } from './jobs/retention-prunes';
import { startNotificationPruneJob } from './jobs/notification-prune';
import { prisma } from './db/prisma-client';
import { startNotificationFanout } from './modules/notifications/services';
import { startFlagCacheInvalidation } from './modules/flags/services';
import { beginShutdown } from './health/shutdown';

const app = createApp();

let server: ReturnType<typeof app.listen> | undefined;
let shuttingDown = false;

// Patient data export worker + expiry cleanup (Phase 8, issue #40).
const stopPatientExports = startPatientExportJobs();
const stopEscrowEventPoller = startEscrowEventPoller();
// Deleted-account tombstone purge (Phase 8, issue #41, docs/adr/0010).
const stopAccountPurge = startAccountPurgeJob();
// Prepared-transaction expiry (Phase 5.5, issue #80): an unsigned
// create_escrow transaction that outlives its window moves the intent back
// to `created` so the patient can prepare again.
const stopPaymentIntentJobs = startPaymentIntentJobs();
// Referral expiry (Phase 3, issue #8): pending referrals nobody acted on
// within REFERRAL_PENDING_TTL_DAYS become `expired`.
const stopReferralExpiry = startReferralExpiryJob();
// Unconfirmed order expiry job (auto-confirm when window elapses with no dispute).
const stopOrderExpiry = startOrderExpiryJob();
// Follow-up requests unbooked past their window (Phase 2, issue #63).
const stopFollowUpExpiry = startFollowUpExpiryJob();
// Notes unsigned after the grace period (Phase 2, issue #64).
const stopConsultationSignOff = startConsultationSignOffJob();
// Expired/consumed auth tokens, revoked sessions and stale SEP-10
// challenges, in bounded batches (Phase 8, issue #276).
const stopAuthTokenPrune = startAuthTokenPruneJob();
// Retention prunes: login-throttle, access-log, idempotency (issue #453).
const stopRetentionPrunes = startRetentionPruneJob();
// Lab-order expiry sweep (issue #453).
const stopLabOrderExpiry = startLabOrderExpiryJob();
// Notifications read more than NOTIFICATION_RETENTION_DAYS ago, in bounded
// batches (Phase 6, issue #449). Unread ones are kept.
const stopNotificationPrune = startNotificationPruneJob();
// Cross-instance real-time notification fan-out (Phase 6, issue #330): a
// dedicated Postgres LISTEN connection, reconnected on loss.
const stopNotificationFanout = startNotificationFanout();
// Cross-instance feature-flag cache invalidation (Phase 8, issue #511): a
// dedicated Postgres LISTEN connection, reconnected on loss.
const stopFlagCacheInvalidation = startFlagCacheInvalidation();

// Startup logging via the structured logger (Phase 9, issue #341). Issue
// #540: a redacted summary of the effective configuration follows in the
// same line's `config` field — job intervals, feature switches, storage
// driver, payments network, CORS origins, rate-limit budgets and the like
// as-is; anything secret-bearing (JWT/signer/provider/webhook secrets, the
// database URL) as `"set"`/`"unset"` only (config/config-summary.ts).
logger.info({ config: buildConfigSummary(config) }, 'backend startup starting');

async function startServer() {
  await Promise.all([validatePlatformSigners(), verifyPaymentsNetwork(), validateSep10Config()]);
  validateWalletLinkConfig();
  if (shuttingDown) return;
  server = app.listen(config.port, () => {
    logger.info(`docforum-core backend listening on :${config.port}`);
  });
  // Phase 8, issue #335: slow-client limits and a keep-alive above the
  // proxy's idle timeout (config.http documents the values). Node requires
  // headersTimeout <= requestTimeout.
  server.keepAliveTimeout = config.http.keepAliveTimeout;
  server.headersTimeout = Math.min(config.http.headersTimeout, config.http.requestTimeout);
  server.requestTimeout = config.http.requestTimeout;
}

void startServer().catch((_error: unknown) => {
  process.exitCode = 1;
});

async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  // Readiness answers 503 `draining` from this point on (issue #546).
  beginShutdown();
  // eslint-disable-next-line no-console
   logger.info(`[shutdown] ${signal} received; draining HTTP requests`);
  stopRetentionPrunes();
  stopLabOrderExpiry();
  stopPatientExports();
  stopEscrowEventPoller();
  stopAccountPurge();
  stopPaymentIntentJobs();
  stopReferralExpiry();
  stopOrderExpiry();
  stopFollowUpExpiry();
  stopConsultationSignOff();
  stopAuthTokenPrune();
  stopNotificationPrune();
  await stopNotificationFanout();
  await stopFlagCacheInvalidation();
  // Give the load balancer time to observe the not-ready answer before the
  // listener closes (issue #546). Default 0 keeps the previous timing.
  if (config.shutdownReadinessGraceMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, config.shutdownReadinessGraceMs));
  }
  if (server) {
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(() => server?.closeAllConnections(), 10_000);
      server!.close(() => {
        clearTimeout(timeout);
        resolve();
      });
    });
  }
  await prisma.$disconnect();
}

process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
process.on('SIGINT', () => { void shutdown('SIGINT'); });

// Patient data export worker + expiry cleanup (Phase 8, issue #40).
startPatientExportJobs();
startEscrowEventPoller();
startOutboxEventJobs();
// Abnormal lab result escalation (Phase 4, issue #72): an unacknowledged
// abnormal/critical result moves to the admin queue once its deadline passes.
startLabResultEscalationJobs();
// Deleted-account tombstone purge (Phase 8, issue #41, docs/adr/0010).
startAccountPurgeJob();
// Prepared-transaction expiry (Phase 5.5, issue #80): an unsigned
// create_escrow transaction that outlives its window moves the intent back
// to `created` so the patient can prepare again.
startPaymentIntentJobs();
// Referral expiry (Phase 3, issue #8): pending referrals nobody acted on
// within REFERRAL_PENDING_TTL_DAYS become `expired`.
startReferralExpiryJob();
// Unconfirmed order expiry job (auto-confirm when window elapses with no dispute).
startOrderExpiryJob();
