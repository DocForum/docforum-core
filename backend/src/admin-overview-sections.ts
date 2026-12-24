// Composition root for the admin overview (Phase 8, issue #123). Each module
// owns its section in its services/; this file is the explicit list of what
// the overview shows, so adding a queue is one line here. Lives outside
// modules/ because it is wiring, not business logic.
//
// Not yet contributed: payments stuck in intermediate states, failed jobs.
// Each needs a count-and-age service in its own module before it can be
// listed here.
import { getOutboxBacklogStats } from './events';
import { doctorVerificationQueueCounts } from './modules/doctors/services';
import { openDisputeCounts } from './modules/orders/services';
import { stalePendingReferralCounts } from './modules/referrals/services';
import {
  expiredPreparedQueueCounts,
  stuckFundingQueueCounts,
} from './modules/payments/services';
import {
  createOverviewCache,
  runOverviewSections,
  type AdminOverview,
  type AdminOverviewSectionDefinition,
} from './utils/admin-overview';

const SECTIONS: AdminOverviewSectionDefinition[] = [
  {
    key: 'doctor-verification',
    label: 'Doctors awaiting verification',
    drillDownPath: '/doctors?verificationStatus=pending',
    run: doctorVerificationQueueCounts,
  },
  {
    key: 'outbox-backlog',
    label: 'Outbox backlog and dead letters',
    drillDownPath: '/admin/outbox/dead-letters',
    run: getOutboxBacklogStats,
  },
  {
    key: 'referrals-pending-too-long',
    label: 'Referrals pending too long',
    drillDownPath: '/admin/referrals?status=pending',
    run: stalePendingReferralCounts,
  },
  {
    key: 'open-order-disputes',
    label: 'Open order disputes',
    drillDownPath: '/admin/disputes',
    run: openDisputeCounts,
  },
];

export const getAdminOverview = createOverviewCache(() => runOverviewSections(SECTIONS));
export const resetAdminOverviewCache = () => {
  getAdminOverview.reset();
};

export type { AdminOverview };
