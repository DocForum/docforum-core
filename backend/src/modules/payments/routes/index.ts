import { Router } from 'express';
import { authenticate, requireRole, requireVerifiedEmail } from '../../../middleware/auth';
import { idempotency } from '../../../middleware/idempotency';
import { apiRateLimit } from '../../../middleware/rate-limit';
import * as paymentsController from '../controllers';

export const paymentsRouter = Router();

// Issue #527: registered before '/mine' so a literal '.csv' suffix is never
// at risk of being swallowed by a future param-style route added after it.
// Rate-limited like the admin list routes: a CSV export is heavier than a
// normal paginated read, so it is worth the same cap.
paymentsRouter.get('/mine.csv', apiRateLimit, authenticate, requireRole('patient'), paymentsController.exportMyPaymentHistoryCsv);
paymentsRouter.get('/mine', authenticate, requireRole('patient'), paymentsController.listMyPayments);
paymentsRouter.get('/facility/ledger', authenticate, requireRole('facility'), paymentsController.listFacilityLedger);
// Issue #329: the same ledger as a streamed CSV download.
paymentsRouter.get('/facility/ledger.csv', authenticate, requireRole('facility'), paymentsController.exportFacilityLedgerCsv);
// Issue #528: per-month, per-asset, per-status totals for the same ledger.
paymentsRouter.get(
  '/facility/ledger/summary',
  apiRateLimit,
  authenticate,
  requireRole('facility'),
  paymentsController.getFacilityLedgerSummary,
);

// Facility manages its own payout wallet.
paymentsRouter.post(
  '/wallet-link',
  authenticate,
  requireRole('patient', 'facility'),
  requireVerifiedEmail,
  paymentsController.linkWallet,
);
paymentsRouter.get(
  '/wallet-link',
  authenticate,
  requireRole('patient', 'facility'),
  paymentsController.getOwnWallet,
);

// Issue #325: admin list of all payment intents with filters.
paymentsRouter.get('/intents', apiRateLimit, authenticate, requireRole('admin'), paymentsController.listIntents);

// Issue #326: patient (payer) and payee facility can read their own intent.
// Admin gets the full admin view; owners get the reduced owner view (no
// internal prepare fields). The route admits all three roles; the controller
// routes admin vs owner internally.
paymentsRouter.get(
  '/intents/:id',
  apiRateLimit,
  authenticate,
  requireRole('admin', 'patient', 'facility'),
  async (req, res) => {
    if (req.user?.role === 'admin') return paymentsController.getIntent(req, res);
    return paymentsController.getOwnIntent(req, res);
  },
);

// ADR 0005 step 2 (issue #80) — the patient prepares their own intent for
// signing. Ownership is enforced in the service (not merely by the role),
// and someone else's intent is a 404 rather than a 403. Money does not move
// in this call, but it is the first half of a payment, so it sits behind
// the same verified-email gate as fund.
paymentsRouter.post(
  '/intents/:id/prepare',
  authenticate,
  requireRole('patient'),
  requireVerifiedEmail,
  paymentsController.prepareIntent,
);

paymentsRouter.post(
  '/intents/:id/submit',
  authenticate,
  requireRole('patient'),
  requireVerifiedEmail,
  paymentsController.submitIntent,
);
paymentsRouter.post(
  '/intents/:id/fund',
  authenticate,
  requireRole('admin'),
  requireVerifiedEmail,
  idempotency(),
  paymentsController.fundIntent,
);
paymentsRouter.post(
  '/intents/:id/release',
  authenticate,
  requireRole('admin'),
  requireVerifiedEmail,
  idempotency(),
  paymentsController.releaseIntent,
);
paymentsRouter.post(
  '/intents/:id/refund',
  authenticate,
  requireRole('admin'),
  requireVerifiedEmail,
  idempotency(),
  paymentsController.refundIntent,
);

// SEP-10 Stellar Web Authentication (issue #77, ADR 0005 step 4): prove
// the caller controls a Stellar address before it is ever trusted as a
// payer or payee. Any authenticated role may link a wallet (patient
// wallets become the payer in v2; facility payout wallets replace the
// type-the-address form), so no role gate here — but a VERIFIED address
// is required, same as every other payments mutation in this module
// (issue #34): a wallet link gated only by a possibly-unverified email
// would be a bypass of the guard POST /payments/wallet-link already has.
paymentsRouter.get(
  '/sep10/challenge',
  authenticate,
  requireVerifiedEmail,
  paymentsController.sep10Challenge,
);
paymentsRouter.post(
  '/sep10/verify',
  authenticate,
  requireVerifiedEmail,
  paymentsController.sep10Verify,
);

// Admin payment views, mounted at /admin/payments next to escrow events.
// Issue #328: facility payout-wallet changes still inside their cool-down.
export const paymentsAdminRouter = Router();
paymentsAdminRouter.get('/wallet-links/pending', authenticate, requireRole('admin'), paymentsController.listPendingWalletLinks);
paymentsAdminRouter.get('/fee-sponsor', authenticate, requireRole('admin'), paymentsController.getFeeSponsorStatus);
