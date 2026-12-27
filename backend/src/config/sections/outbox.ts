import { positiveNumber } from '../helpers';

// Transactional outbox dispatcher settings (issue #535). `src/jobs/
// outbox-events.ts` used to hard-code every one of these; the jobs README
// called it out as the one scheduler with "no env var and no startup run."
// During a Stellar RPC outage the only way to stop settlement events dying
// after five quick attempts, or to slow polling, was a code change — this
// section makes all of it configurable, defaulting to the previous values.
//
// Deliberately NOT `positiveNumber` (../helpers): that helper silently falls
// back to the default on a bad value, which is fine for most sections but
// wrong here — a misconfigured retry window during an incident should fail
// the process at startup, not quietly behave like nothing was set. See
// `payments.ts`'s `PAYOUT_PRIVACY_MODE` check for the same "throw at module
// load" pattern.

function positiveInt(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer; got "${raw}".`);
  }
  return value;
}

const batchSize = positiveInt('OUTBOX_BATCH_SIZE', process.env.OUTBOX_BATCH_SIZE, 25);
const maxAttempts = positiveInt('OUTBOX_MAX_ATTEMPTS', process.env.OUTBOX_MAX_ATTEMPTS, 5);
const leaseMs = positiveInt('OUTBOX_LEASE_MS', process.env.OUTBOX_LEASE_MS, 60_000);
const retryBaseMs = positiveInt('OUTBOX_RETRY_BASE_MS', process.env.OUTBOX_RETRY_BASE_MS, 5_000);
const retryMaxMs = positiveInt('OUTBOX_RETRY_MAX_MS', process.env.OUTBOX_RETRY_MAX_MS, 60 * 60 * 1000);
const workerIntervalMs = positiveInt('OUTBOX_WORKER_INTERVAL_MS', process.env.OUTBOX_WORKER_INTERVAL_MS, 5_000);

if (retryBaseMs > retryMaxMs) {
  throw new Error(
    `OUTBOX_RETRY_BASE_MS (${retryBaseMs}) must not be greater than OUTBOX_RETRY_MAX_MS (${retryMaxMs}).`,
  );
}

export const outbox = {
  /** Rows claimed per dispatch tick. */
  batchSize,
  /**
   * Attempts before an event is dead-lettered. Edge case (AGENTS.md):
   * raising this must not resurrect already-`dead` rows — dead-lettering is
   * a one-way status transition the job never re-queues from, independent
   * of what this number is set to later.
   */
  maxAttempts,
  /** How long a claimed-but-unprocessed row is considered leased before
   * another dispatch run may reclaim it (a crashed worker's rows). */
  leaseMs,
  /** First retry delay; doubles per attempt up to `retryMaxMs`. */
  retryBaseMs,
  /** Exponential backoff ceiling. */
  retryMaxMs,
  /** Poll interval between dispatch ticks. */
  workerIntervalMs,
  /** A pending event whose age reaches this many minutes counts as backlog in
   * the admin overview (Phase 8, issue #505). */
  pendingBacklogMinutes: positiveNumber(process.env.OUTBOX_PENDING_BACKLOG_MINUTES, 10),
} as const;
