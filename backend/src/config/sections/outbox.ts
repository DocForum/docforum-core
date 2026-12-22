import { positiveNumber } from '../helpers';

// Transactional outbox monitoring (Phase 8, issue #505).
export const outbox = {
  /** A pending event whose age reaches this many minutes counts as backlog in
   * the admin overview. */
  pendingBacklogMinutes: positiveNumber(process.env.OUTBOX_PENDING_BACKLOG_MINUTES, 10),
} as const;
