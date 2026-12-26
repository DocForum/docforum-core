import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/jobs/patient-exports', () => ({ startPatientExportJobs: vi.fn() }));
vi.mock('../../src/jobs/escrow-events', () => ({ startEscrowEventPoller: vi.fn() }));
vi.mock('../../src/jobs/outbox-events', () => ({ startOutboxEventJobs: vi.fn() }));
vi.mock('../../src/jobs/lab-result-escalation', () => ({ startLabResultEscalationJobs: vi.fn() }));
vi.mock('../../src/jobs/account-purge', () => ({ startAccountPurgeJob: vi.fn() }));
vi.mock('../../src/jobs/payment-intents', () => ({ startPaymentIntentJobs: vi.fn() }));
vi.mock('../../src/jobs/referral-expiry', () => ({ startReferralExpiryJob: vi.fn() }));
vi.mock('../../src/jobs/order-expiry', () => ({ startOrderExpiryJob: vi.fn() }));
vi.mock('../../src/jobs/follow-up-expiry', () => ({ startFollowUpExpiryJob: vi.fn() }));
vi.mock('../../src/jobs/consultation-sign-off', () => ({ startConsultationSignOffJob: vi.fn() }));
vi.mock('../../src/jobs/auth-token-prune', () => ({ startAuthTokenPruneJob: vi.fn() }));
vi.mock('../../src/jobs/retention-prunes', () => ({ startRetentionPruneJob: vi.fn() }));
vi.mock('../../src/jobs/lab-order-expiry', () => ({ startLabOrderExpiryJob: vi.fn() }));
vi.mock('../../src/jobs/notification-prune', () => ({ startNotificationPruneJob: vi.fn() }));
vi.mock('../../src/modules/notifications/services', () => ({ startNotificationFanout: vi.fn() }));
vi.mock('../../src/modules/flags/services', () => ({ startFlagCacheInvalidation: vi.fn() }));

import * as patientExports from '../../src/jobs/patient-exports';
import * as escrowEvents from '../../src/jobs/escrow-events';
import * as outboxEvents from '../../src/jobs/outbox-events';
import * as labResultEscalation from '../../src/jobs/lab-result-escalation';
import * as accountPurge from '../../src/jobs/account-purge';
import * as paymentIntents from '../../src/jobs/payment-intents';
import * as referralExpiry from '../../src/jobs/referral-expiry';
import * as orderExpiry from '../../src/jobs/order-expiry';
import * as followUpExpiry from '../../src/jobs/follow-up-expiry';
import * as consultationSignOff from '../../src/jobs/consultation-sign-off';
import * as authTokenPrune from '../../src/jobs/auth-token-prune';
import * as retentionPrunes from '../../src/jobs/retention-prunes';
import * as labOrderExpiry from '../../src/jobs/lab-order-expiry';
import * as notificationPrune from '../../src/jobs/notification-prune';
import * as notificationsServices from '../../src/modules/notifications/services';
import * as flagsServices from '../../src/modules/flags/services';
import { startBackgroundJobs } from '../../src/jobs/background-jobs';

const starters: Array<ReturnType<typeof vi.fn>> = [
  patientExports.startPatientExportJobs,
  escrowEvents.startEscrowEventPoller,
  outboxEvents.startOutboxEventJobs,
  labResultEscalation.startLabResultEscalationJobs,
  accountPurge.startAccountPurgeJob,
  paymentIntents.startPaymentIntentJobs,
  referralExpiry.startReferralExpiryJob,
  orderExpiry.startOrderExpiryJob,
  followUpExpiry.startFollowUpExpiryJob,
  consultationSignOff.startConsultationSignOffJob,
  authTokenPrune.startAuthTokenPruneJob,
  retentionPrunes.startRetentionPruneJob,
  labOrderExpiry.startLabOrderExpiryJob,
  notificationPrune.startNotificationPruneJob,
  notificationsServices.startNotificationFanout,
  flagsServices.startFlagCacheInvalidation,
] as unknown as Array<ReturnType<typeof vi.fn>>;

// One stop mock per job; the last two (fan-out listeners) are async.
const stops: Array<ReturnType<typeof vi.fn>> = starters.map((_starter, index) =>
  index >= starters.length - 2 ? vi.fn(async () => {}) : vi.fn(),
);

function wireStops() {
  starters.forEach((starter, index) => {
    starter.mockImplementation(() => stops[index]);
  });
}

afterEach(() => {
  vi.clearAllMocks();
});

describe('startBackgroundJobs (issue #452)', () => {
  it('starts every background job exactly once', () => {
    wireStops();
    startBackgroundJobs();
    for (const starter of starters) {
      expect(starter).toHaveBeenCalledTimes(1);
    }
  });

  it('stopAll() calls every stop function exactly once', async () => {
    wireStops();
    const stopAll = startBackgroundJobs();
    await stopAll();
    for (const stop of stops) {
      expect(stop).toHaveBeenCalledTimes(1);
    }
  });
});
