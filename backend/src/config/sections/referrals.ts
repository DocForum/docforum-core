import { positiveInteger, positiveNumber } from '../helpers';

// Referral expiry (Phase 3, issue #8). A referral still `pending` this
// long after it was created — or after it last returned to `pending` —
// is moved to the terminal `expired` state by an interval sweep
// (src/jobs/referral-expiry.ts). A v1 default, not a tuned value.
export const referrals = {
  pendingTtlDays: positiveNumber(process.env.REFERRAL_PENDING_TTL_DAYS, 14),
  expirySweepIntervalSeconds: positiveNumber(process.env.REFERRAL_EXPIRY_SWEEP_INTERVAL_SECONDS, 60 * 60),
  // Issue #534: how many days before a pending referral's TTL deadline to
  // send the referring doctor a single reminder. Must stay below
  // pendingTtlDays — a reminder window that reaches past the deadline would
  // never fire before the sweep expires the referral instead.
  expiryReminderDays: positiveNumber(process.env.REFERRAL_EXPIRY_REMINDER_DAYS, 3),
  // Issue #506: admin overview counts pending referrals whose last state
  // change is older than this many days. Must stay below pendingTtlDays so
  // the overview surfaces a referral before the expiry sweep hides it.
  pendingStaleDays: positiveNumber(process.env.REFERRAL_PENDING_STALE_DAYS, 5),
  // Issue #501 (PRD §8.2.3): how many referral-origin no-shows it takes to
  // expire a referral. Two is a deliberately boring v1 default, not a tuned
  // threshold. A value of 1 means the first no-show expires the referral.
  noShowExpiryThreshold: positiveInteger(process.env.REFERRAL_NO_SHOW_EXPIRY_THRESHOLD, 2),
} as const;
